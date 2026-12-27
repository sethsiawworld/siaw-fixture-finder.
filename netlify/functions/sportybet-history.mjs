import { connectLambda, getStore } from "@netlify/blobs";

const ENDPOINT =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

const STORE_NAME = "siaw-fixture-finder-history";

const COUNT = 20;
const MAX_BATCHES = 20;
const DELAY_MS = 350;

const DAY_MS = 24 * 60 * 60 * 1000;

const SPORTS = {
  football: {
    name: "Football",
    sportId: "sr:sport:1"
  },
  basketball: {
    name: "Basketball",
    sportId: "sr:sport:2"
  },
  american_football: {
    name: "American Football",
    sportId: "sr:sport:16"
  },
  baseball: {
    name: "Baseball",
    sportId: "sr:sport:3"
  },
  cricket: {
    name: "Cricket",
    sportId: "sr:sport:21"
  },
  ice_hockey: {
    name: "Ice Hockey",
    sportId: "sr:sport:4"
  },
  rugby_league: {
    name: "Rugby League",
    sportId: "sr:sport:12",
    categoryId: "sr:category:83"
  },
  rugby_union: {
    name: "Rugby Union",
    sportId: "sr:sport:12",
    categoryId: "sr:category:82"
  },
  tennis: {
    name: "Tennis",
    sportId: "sr:sport:5"
  }
};

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(body)
  };
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function getDayBounds(date) {
  const start = Date.parse(`${date}T00:00:00.000Z`);

  return {
    startTime: start,
    endTime: start + DAY_MS - 1
  };
}

function isCompleted(event) {
  const status = Number(event?.status);

  const matchStatus = String(
    event?.matchStatus || ""
  ).trim().toLowerCase();

  return status === 4 || matchStatus === "ended";
}

function normalizeHistoricalEvent(event, sportKey, config, tournament) {
  const eventId = String(event?.eventId || "");

  if (!eventId) return null;

  return {
    eventId,
    gameId: String(event?.gameId || ""),
    sport: sportKey,
    sportName: config.name,
    sportId: config.sportId,
    categoryId: config.categoryId || null,

    competition: String(
      tournament?.name ||
      event?.tournament?.name ||
      ""
    ),

    tournamentId: String(
      tournament?.id ||
      event?.tournament?.id ||
      ""
    ),

    home: String(event?.homeTeamName || ""),
    away: String(event?.awayTeamName || ""),

    kickoff: Number(event?.estimateStartTime || 0),

    status: event?.status ?? null,
    matchStatus: event?.matchStatus ?? null,

    completionStatus: isCompleted(event)
      ? "completed"
      : "unverified",

    homeScore: event?.homeScore ?? null,
    awayScore: event?.awayScore ?? null,

    regularTimeScore: event?.regularTimeScore ?? null,
    setScore: event?.setScore ?? null,
    gameScore: event?.gameScore ?? null,

    source: "sportybet_gh",
    raw: event
  };
}

async function fetchBatch(config, date, cursor) {
  const bounds = getDayBounds(date);

  const params = new URLSearchParams({
    count: String(COUNT),
    lastId: cursor || "",
    sportId: config.sportId,
    startTime: String(bounds.startTime),
    endTime: String(bounds.endTime),
    OperId: "2",
    _t: String(Date.now())
  });

  if (config.categoryId) {
    params.set("categoryId", config.categoryId);
  }

  const response = await fetch(
    `${ENDPOINT}?${params.toString()}`,
    {
      method: "GET",
      headers: {
        "Accept": "application/json, text/plain, */*",
        "Origin": "https://www.sportybet.com",
        "Referer": "https://www.sportybet.com/gh/"
      },
      signal: AbortSignal.timeout(15000)
    }
  );

  const text = await response.text();

  let result;

  try {
    result = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `${config.name}: SportyBet returned unreadable data.`
    );
  }

  if (!response.ok) {
    throw new Error(
      `${config.name}: HTTP ${response.status}.`
    );
  }

  if (Number(result?.bizCode) !== 10000) {
    const code = result?.bizCode ?? "unknown";

    if (String(code) === "19411") {
      throw new Error(
        `${config.name}: SportyBet rate-limited the historical request.`
      );
    }

    throw new Error(
      `${config.name}: SportyBet error ${code}.`
    );
  }

  return result?.data || {};
}

async function fetchSportHistory(sportKey, date) {
  const config = SPORTS[sportKey];

  const eventsById = new Map();
  const batches = [];

  let cursor = "";
  let batchesCompleted = 0;
  let paginationComplete = false;

  const usedCursors = new Set();

  for (
    let batchNumber = 1;
    batchNumber <= MAX_BATCHES;
    batchNumber++
  ) {
    if (batchNumber > 1) {
      await sleep(DELAY_MS);
    }

    const data = await fetchBatch(config, date, cursor);

    batchesCompleted++;

    const tournaments = Array.isArray(data.tournaments)
      ? data.tournaments
      : [];

    let eventRows = 0;
    let duplicates = 0;

    for (const tournament of tournaments) {
      const tournamentEvents = Array.isArray(tournament?.events)
        ? tournament.events
        : [];

      for (const event of tournamentEvents) {
        eventRows++;

        const normalized = normalizeHistoricalEvent(
          event,
          sportKey,
          config,
          tournament
        );

        if (!normalized) continue;

        if (eventsById.has(normalized.eventId)) {
          duplicates++;
        }

        eventsById.set(normalized.eventId, normalized);
      }
    }

    const lastTournament =
      tournaments[tournaments.length - 1];

    const nextCursor = String(
      lastTournament?.id || ""
    );

    batches.push({
      batch: batchNumber,
      tournamentCount: tournaments.length,
      eventRows,
      uniqueEvents: eventsById.size,
      duplicateRows: duplicates,
      moreEvents: data.moreEvents === true
    });

    if (data.moreEvents !== true) {
      paginationComplete = true;
      break;
    }

    if (!nextCursor || usedCursors.has(nextCursor)) {
      throw new Error(
        `${config.name}: pagination cursor was missing or repeated.`
      );
    }

    usedCursors.add(nextCursor);
    cursor = nextCursor;
  }

  if (!paginationComplete) {
    throw new Error(
      `${config.name}: pagination exceeded ${MAX_BATCHES} batches. No incomplete archive was saved.`
    );
  }

  return {
    sport: sportKey,
    sportName: config.name,
    sportId: config.sportId,
    categoryId: config.categoryId || null,
    date,
    batchesCompleted,
    paginationComplete,
    totalEventRows: batches.reduce(
      (sum, batch) => sum + batch.eventRows,
      0
    ),
    uniqueEventIds: eventsById.size,
    duplicateEventRows:
      batches.reduce(
        (sum, batch) => sum + batch.duplicateRows,
        0
      ),
    batches,
    events: Array.from(eventsById.values())
  };
}

async function saveSportArchive(store, result) {
  const key = `results/${result.date}/${result.sport}.json`;

  let previous = null;

  try {
    previous = await store.get(key, {
      type: "json"
    });
  } catch {
    previous = null;
  }

  const merged = new Map();

  for (const event of previous?.events || []) {
    if (event?.eventId) {
      merged.set(String(event.eventId), event);
    }
  }

  for (const event of result.events) {
    if (event?.eventId) {
      merged.set(String(event.eventId), event);
    }
  }

  const savedAt = Date.now();

  const record = {
    date: result.date,
    sport: result.sport,
    sportName: result.sportName,
    sportId: result.sportId,
    categoryId: result.categoryId,
    savedAt,
    savedAtISO: new Date(savedAt).toISOString(),
    paginationComplete: true,
    totalUniqueEvents: merged.size,
    events: Array.from(merged.values())
  };

  await store.setJSON(key, record);

  return {
    key,
    savedEvents: record.totalUniqueEvents,
    savedAtISO: record.savedAtISO
  };
}

export const handler = async event => {
  const startedAt = Date.now();

  if (event.httpMethod !== "GET") {
    return jsonResponse(405, {
      ok: false,
      error: "Use GET to retrieve historical results."
    });
  }

  try {
    const params = event.queryStringParameters || {};

    const date = String(params.date || "");

    if (!validDate(date)) {
      return jsonResponse(400, {
        ok: false,
        error: "Provide a valid date using YYYY-MM-DD."
      });
    }

    const requested = String(params.sports || "all")
      .split(",")
      .map(value => value.trim())
      .filter(Boolean);

    const selectedSports =
      requested.includes("all")
        ? Object.keys(SPORTS)
        : requested;

    const invalidSports = selectedSports.filter(
      sport => !Object.hasOwn(SPORTS, sport)
    );

    if (invalidSports.length > 0 || selectedSports.length === 0) {
      return jsonResponse(400, {
        ok: false,
        error: "One or more requested sports are not supported.",
        invalidSports,
        supportedSports: Object.keys(SPORTS)
      });
    }

    connectLambda(event);

    const store = getStore(STORE_NAME);

    const results = [];
    const errors = [];

    // Fetch sequentially to reduce pressure on SportyBet.
    for (const sport of selectedSports) {
      try {
        const result = await fetchSportHistory(sport, date);

        const saved = await saveSportArchive(store, result);

        results.push({
          sport: result.sport,
          sportName: result.sportName,
          batchesCompleted: result.batchesCompleted,
          paginationComplete: result.paginationComplete,
          totalEventRows: result.totalEventRows,
          uniqueEventIds: result.uniqueEventIds,
          duplicateEventRows: result.duplicateEventRows,
          savedEvents: saved.savedEvents,
          savedAtISO: saved.savedAtISO,
          storageKey: saved.key
        });

      } catch (error) {
        errors.push({
          sport,
          error: error?.message || String(error)
        });
      }
    }

    const successful = results.length;
    const failed = errors.length;

    return jsonResponse(
      failed > 0 ? 207 : 200,
      {
        ok: failed === 0,
        source: "SportyBet Ghana historical results",
        date,
        timezone: "Africa/Accra (UTC+0)",
        requestedSports: selectedSports,
        successfulSports: successful,
        failedSports: failed,
        archiveStore: STORE_NAME,
        results,
        errors,
        processingTimeMs: Date.now() - startedAt
      }
    );

  } catch (error) {
    console.error(
      "SportyBet historical archive error:",
      error?.message
    );

    return jsonResponse(502, {
      ok: false,
      error: error?.message || String(error),
      processingTimeMs: Date.now() - startedAt
    });
  }
};
