
import { connectLambda, getStore } from "@netlify/blobs";

const ENDPOINT =
  "https://www.sportybet.com/api/gh/factsCenter/eventResultList";

const STORE_NAME = "siaw-fixture-finder-history";

const COUNT = 20;
const MAX_BATCHES = 20;
const DELAY_MS = 350;

const DAY_MS = 24 * 60 * 60 * 1000;

const MIN_TIMESTAMP = Date.UTC(2000, 0, 1);
const MAX_TIMESTAMP = Date.UTC(2100, 0, 1);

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

/**
 * Converts supported SportyBet timestamp formats to milliseconds.
 * Numeric timestamps below 1 trillion are treated as seconds.
 */
function normalizeTimestamp(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  let timestamp = Number(value);

  if (!Number.isFinite(timestamp)) {
    const parsed = Date.parse(String(value));

    if (!Number.isFinite(parsed)) {
      return null;
    }

    timestamp = parsed;
  }

  // Convert Unix seconds to milliseconds.
  if (Math.abs(timestamp) < 1e12) {
    timestamp *= 1000;
  }

  if (
    !Number.isFinite(timestamp) ||
    timestamp < MIN_TIMESTAMP ||
    timestamp >= MAX_TIMESTAMP
  ) {
    return null;
  }

  return Math.trunc(timestamp);
}

function getEventKickoff(event) {
  const candidates = [
    ["estimateStartTime", event?.estimateStartTime],
    ["startTime", event?.startTime],
    ["eventStartTime", event?.eventStartTime],
    ["kickoff", event?.kickoff]
  ];

  for (const [field, value] of candidates) {
    const timestamp = normalizeTimestamp(value);

    if (timestamp !== null) {
      return {
        kickoff: timestamp,
        kickoffField: field
      };
    }
  }

  return {
    kickoff: null,
    kickoffField: null
  };
}

function normalizeHistoricalEvent(
  event,
  sportKey,
  config,
  tournament
) {
  const eventId = String(event?.eventId || "").trim();

  if (!eventId) {
    return null;
  }

  const home = String(event?.homeTeamName || "").trim();
  const away = String(event?.awayTeamName || "").trim();

  const kickoffData = getEventKickoff(event);
  const kickoff = kickoffData.kickoff;

  const kickoffDate =
    kickoff !== null
      ? new Date(kickoff).toISOString().slice(0, 10)
      : null;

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

    home,
    away,

    kickoff,
    kickoffDate,
    kickoffField: kickoffData.kickoffField,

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

function createDiagnostics() {
  return {
    eventRowsReceived: 0,
    recordsWithEventId: 0,
    recordsWithoutEventId: 0,
    missingHomeTeam: 0,
    missingAwayTeam: 0,
    missingBothTeams: 0,
    missingKickoff: 0,
    validKickoff: 0,
    kickoffOutsideRequestedDate: 0,
    validFixtureRows: 0
  };
}

function inspectHistoricalRecord(record, date, diagnostics) {
  const hasHome = Boolean(record.home);
  const hasAway = Boolean(record.away);
  const hasKickoff = Number.isFinite(record.kickoff);

  if (!hasHome) diagnostics.missingHomeTeam++;
  if (!hasAway) diagnostics.missingAwayTeam++;

  if (!hasHome && !hasAway) {
    diagnostics.missingBothTeams++;
  }

  if (!hasKickoff) {
    diagnostics.missingKickoff++;
  } else {
    diagnostics.validKickoff++;

    if (record.kickoffDate !== date) {
      diagnostics.kickoffOutsideRequestedDate++;
    }
  }

  if (
    hasHome &&
    hasAway &&
    hasKickoff &&
    record.kickoffDate === date
  ) {
    diagnostics.validFixtureRows++;
  }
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
  const diagnostics = createDiagnostics();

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
        diagnostics.eventRowsReceived++;

        const normalized = normalizeHistoricalEvent(
          event,
          sportKey,
          config,
          tournament
        );

        if (!normalized) {
          diagnostics.recordsWithoutEventId++;
          continue;
        }

        diagnostics.recordsWithEventId++;

        inspectHistoricalRecord(
          normalized,
          date,
          diagnostics
        );

        if (eventsById.has(normalized.eventId)) {
          duplicates++;
        }

        // The latest copy of an event ID replaces an older copy.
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

    totalEventRows: diagnostics.eventRowsReceived,
    uniqueEventIds: eventsById.size,

    duplicateEventRows: batches.reduce(
      (sum, batch) => sum + batch.duplicateRows,
      0
    ),

    diagnostics,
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

    diagnostics: result.diagnostics,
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
          storageKey: saved.key,
          diagnostics: result.diagnostics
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
