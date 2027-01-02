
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

const REFERENCE_DATE = "2026-12-24";
const REFERENCE_SPORT = "basketball";

const REFERENCE_GAMES = [
  {
    gameId: "37241",
    expectedHome: "Al Khewaildia",
    expectedAway: "Modar"
  },
  {
    gameId: "16520",
    expectedHome: "AL Khowaidliyah",
    expectedAway: "Muhdar"
  }
];

const SPORTS = {
  football: { name: "Football", sportId: "sr:sport:1" },
  basketball: { name: "Basketball", sportId: "sr:sport:2" },
  american_football: {
    name: "American Football",
    sportId: "sr:sport:16"
  },
  baseball: { name: "Baseball", sportId: "sr:sport:3" },
  cricket: { name: "Cricket", sportId: "sr:sport:21" },
  ice_hockey: { name: "Ice Hockey", sportId: "sr:sport:4" },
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
  tennis: { name: "Tennis", sportId: "sr:sport:5" }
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

/* -------------------------------------------------------
   SUPABASE AUTHENTICATION AND ACCOUNT APPROVAL
------------------------------------------------------- */

async function authorizeRequest(event) {
  const supabaseUrl = String(
    process.env.SUPABASE_URL || ""
  ).replace(/\/+$/, "");

  const publishableKey = String(
    process.env.SUPABASE_PUBLISHABLE_KEY || ""
  ).trim();

  if (!supabaseUrl || !publishableKey) {
    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Authentication service is not configured."
      })
    };
  }

  const headers = event?.headers || {};

  const authorizationEntry = Object.entries(headers)
    .find(([key]) => key.toLowerCase() === "authorization");

  const authorization = String(
    authorizationEntry?.[1] || ""
  ).trim();

  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);

  if (!tokenMatch) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "Please sign in to use the scanner."
      })
    };
  }

  const accessToken = tokenMatch[1].trim();

  if (!accessToken) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "Your login session is invalid."
      })
    };
  }

  let userResponse;

  try {
    userResponse = await fetch(
      `${supabaseUrl}/auth/v1/user`,
      {
        method: "GET",
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${accessToken}`
        },
        signal: AbortSignal.timeout(10000)
      }
    );
  } catch (error) {
    console.error(
      "Supabase user verification request failed:",
      error?.message || String(error)
    );

    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Could not contact the authentication service."
      })
    };
  }

  if (!userResponse.ok) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "Your session is invalid or has expired. Please sign in again."
      })
    };
  }

  let user;

  try {
    user = await userResponse.json();
  } catch {
    user = null;
  }

  if (!user?.id) {
    return {
      ok: false,
      response: jsonResponse(401, {
        ok: false,
        error: "Could not verify your account."
      })
    };
  }

  let profileResponse;

  try {
    const profileUrl = new URL(
      `${supabaseUrl}/rest/v1/profiles`
    );

    profileUrl.searchParams.set("id", `eq.${user.id}`);
    profileUrl.searchParams.set(
      "select",
      "id,role,approval_status"
    );

    profileResponse = await fetch(profileUrl.toString(), {
      method: "GET",
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    console.error(
      "Supabase profile verification request failed:",
      error?.message || String(error)
    );

    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Could not check your account approval."
      })
    };
  }

  if (!profileResponse.ok) {
    console.error(
      "Supabase profile verification returned HTTP",
      profileResponse.status
    );

    return {
      ok: false,
      response: jsonResponse(503, {
        ok: false,
        error: "Account approval could not be verified."
      })
    };
  }

  let profiles;

  try {
    profiles = await profileResponse.json();
  } catch {
    profiles = [];
  }

  const profile = Array.isArray(profiles)
    ? profiles[0]
    : null;

  if (!profile) {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        error: "Your account profile was not found."
      })
    };
  }

  if (profile.approval_status !== "approved") {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        approval_status: profile.approval_status || "pending",
        error: "Your account has not been approved yet."
      })
    };
  }

  if (!["user", "admin"].includes(profile.role)) {
    return {
      ok: false,
      response: jsonResponse(403, {
        ok: false,
        error: "Your account does not have permission to use the scanner."
      })
    };
  }

  return {
    ok: true,
    userId: user.id,
    role: profile.role
  };
}

/* -------------------------------------------------------
   DATE AND TIMESTAMP HELPERS
------------------------------------------------------- */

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
  const startTime = Date.parse(`${date}T00:00:00.000Z`);

  return {
    startTime,
    endTime: startTime + DAY_MS - 1
  };
}

function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  let timestamp = Number(value);

  if (!Number.isFinite(timestamp)) {
    timestamp = Date.parse(String(value));

    if (!Number.isFinite(timestamp)) {
      return null;
    }
  }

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
    const kickoff = normalizeTimestamp(value);

    if (kickoff !== null) {
      return { kickoff, kickoffField: field };
    }
  }

  return {
    kickoff: null,
    kickoffField: null
  };
}

function isCompleted(event) {
  const status = Number(event?.status);

  const matchStatus = String(event?.matchStatus || "")
    .trim()
    .toLowerCase();

  return status === 4 || matchStatus === "ended";
}

/* -------------------------------------------------------
   HISTORICAL EVENT NORMALIZATION
------------------------------------------------------- */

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

  const tournamentData =
    event?.tournament &&
    typeof event.tournament === "object"
      ? event.tournament
      : {};

  const countryData =
    tournament?.country ||
    tournamentData?.country ||
    event?.country ||
    {};

  return {
    eventId,
    gameId: String(event?.gameId || ""),
    sport: sportKey,
    sportName: config.name,
    sportId: config.sportId,
    categoryId: config.categoryId || null,

    competition: String(
      tournament?.name ||
      tournamentData?.name ||
      ""
    ),

    tournamentId: String(
      tournament?.id ||
      tournamentData?.id ||
      ""
    ),

    country: String(
      countryData?.name ||
      (typeof countryData === "string" ? countryData : "") ||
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

/* -------------------------------------------------------
   HISTORICAL DATA DIAGNOSTICS
------------------------------------------------------- */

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

function referenceDiagnosticRecord(
  event,
  tournament,
  sportKey
) {
  const gameId = String(event?.gameId || "").trim();

  const reference = REFERENCE_GAMES.find(
    item => item.gameId === gameId
  );

  if (!reference) {
    return null;
  }

  const kickoffData = getEventKickoff(event);
  const kickoff = kickoffData.kickoff;

  const tournamentData =
    event?.tournament &&
    typeof event.tournament === "object"
      ? event.tournament
      : {};

  return {
    requestedGameId: reference.gameId,
    expectedHome: reference.expectedHome,
    expectedAway: reference.expectedAway,

    receivedGameId: gameId,
    eventId: String(event?.eventId || ""),
    sport: sportKey,

    home: String(event?.homeTeamName || ""),
    away: String(event?.awayTeamName || ""),

    competition: String(
      tournament?.name ||
      tournamentData?.name ||
      ""
    ),

    tournamentId: String(
      tournament?.id ||
      tournamentData?.id ||
      ""
    ),

    kickoff,

    kickoffDate:
      kickoff !== null
        ? new Date(kickoff).toISOString().slice(0, 10)
        : null,

    kickoffField: kickoffData.kickoffField
  };
}

/* -------------------------------------------------------
   SPORTYBET HISTORICAL REQUEST
------------------------------------------------------- */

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

  const requestParameters = {};

  for (const [key, value] of params.entries()) {
    if (key !== "_t") {
      requestParameters[key] = value;
    }
  }

  const response = await fetch(
    `${ENDPOINT}?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json, text/plain, */*",
        Origin: "https://www.sportybet.com",
        Referer: "https://www.sportybet.com/gh/"
      },
      signal: AbortSignal.timeout(15000)
    }
  );

  const responseText = await response.text();

  let result;

  try {
    result = responseText
      ? JSON.parse(responseText)
      : {};
  } catch {
    throw new Error(
      `${config.name}: SportyBet returned unreadable data.`
    );
  }

  const meta = {
    httpStatus: response.status,
    httpOk: response.ok,
    bizCode: result?.bizCode ?? null,
    responseKeys: Object.keys(result || {}),
    dataKeys: Object.keys(result?.data || {}),
    requestParameters
  };

  if (!response.ok) {
    const error = new Error(
      `${config.name}: HTTP ${response.status}.`
    );

    error.paginationMeta = meta;
    throw error;
  }

  if (Number(result?.bizCode) !== 10000) {
    const code = result?.bizCode ?? "unknown";

    const message = String(code) === "19411"
      ? `${config.name}: SportyBet rate-limited the historical request.`
      : `${config.name}: SportyBet error ${code}.`;

    const error = new Error(message);
    error.paginationMeta = meta;

    throw error;
  }

  return {
    data: result?.data || {},
    meta
  };
}

function summarizeTournament(tournament) {
  const tournamentEvents = Array.isArray(tournament?.events)
    ? tournament.events
    : [];

  return {
    id: String(tournament?.id || ""),
    name: String(tournament?.name || ""),
    eventRows: tournamentEvents.length
  };
}

function getReferenceIdsFromRows(rows) {
  return REFERENCE_GAMES.map(reference => ({
    gameId: reference.gameId,
    found: rows.some(
      row => row.requestedGameId === reference.gameId
    )
  }));
}

/* -------------------------------------------------------
   FETCH ALL HISTORICAL PAGES FOR ONE SPORT
------------------------------------------------------- */

async function fetchSportHistory(sportKey, date) {
  const config = SPORTS[sportKey];

  const eventsById = new Map();
  const batches = [];
  const diagnostics = createDiagnostics();
  const referenceRowsReceived = [];

  let cursor = "";
  let batchesCompleted = 0;
  let paginationComplete = false;
  let terminationReason = null;
  let failedBatch = null;

  const usedCursors = new Set();

  for (
    let batchNumber = 1;
    batchNumber <= MAX_BATCHES;
    batchNumber++
  ) {
    if (batchNumber > 1) {
      await sleep(DELAY_MS);
    }

    let batchResponse;

    try {
      batchResponse = await fetchBatch(
        config,
        date,
        cursor
      );
    } catch (error) {
      failedBatch = {
        batch: batchNumber,
        cursorSent: cursor || "",
        requestParameters:
          error?.paginationMeta?.requestParameters || null,
        httpStatus:
          error?.paginationMeta?.httpStatus ?? null,
        httpOk:
          error?.paginationMeta?.httpOk ?? null,
        bizCode:
          error?.paginationMeta?.bizCode ?? null,
        responseKeys:
          error?.paginationMeta?.responseKeys || [],
        dataKeys:
          error?.paginationMeta?.dataKeys || [],
        error: error?.message || String(error)
      };

      terminationReason = "request_failed";

      error.paginationDiagnostics = {
        batchesCompleted,
        paginationComplete: false,
        paginationTerminationReason: terminationReason,
        batches,
        failedBatch,
        diagnostics,
        referenceRowsReceived
      };

      throw error;
    }

    const { data, meta } = batchResponse;

    batchesCompleted++;

    const tournaments = Array.isArray(data.tournaments)
      ? data.tournaments
      : [];

    let eventRows = 0;
    let duplicates = 0;

    const batchReferenceRows = [];

    for (const tournament of tournaments) {
      const tournamentEvents = Array.isArray(tournament?.events)
        ? tournament.events
        : [];

      for (const event of tournamentEvents) {
        eventRows++;
        diagnostics.eventRowsReceived++;

        const referenceRow = referenceDiagnosticRecord(
          event,
          tournament,
          sportKey
        );

        if (referenceRow) {
          referenceRowsReceived.push(referenceRow);
          batchReferenceRows.push(referenceRow);
        }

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

        eventsById.set(
          normalized.eventId,
          normalized
        );
      }
    }

    const lastTournament =
      tournaments[tournaments.length - 1];

    const nextCursor = String(lastTournament?.id || "");

    const moreEventsRaw = data.moreEvents;
    const moreEventsType = typeof moreEventsRaw;

    const moreEventsIsTrue = moreEventsRaw === true;

    const tournamentSummaries = tournaments.map(
      summarizeTournament
    );

    batches.push({
      batch: batchNumber,

      cursorSent: cursor || "",
      requestParameters: meta.requestParameters,

      httpStatus: meta.httpStatus,
      httpOk: meta.httpOk,
      bizCode: meta.bizCode,

      responseKeys: meta.responseKeys,
      dataKeys: meta.dataKeys,

      tournamentCount: tournaments.length,
      tournaments: tournamentSummaries,

      eventRows,
      uniqueEvents: eventsById.size,
      duplicateRows: duplicates,

      moreEventsRaw:
        moreEventsRaw === undefined
          ? "undefined"
          : moreEventsRaw,

      moreEventsType,
      moreEvents: moreEventsIsTrue,

      lastTournamentCursorCandidate: nextCursor,

      referenceGameIdsFound:
        getReferenceIdsFromRows(batchReferenceRows),

      referenceRows: batchReferenceRows
    });

    /*
     * Only an explicit boolean false confirms that
     * SportyBet has no more pages to return.
     *
     * Missing or invalid pagination information must
     * never cause an incomplete archive to be saved.
     */

    if (moreEventsRaw === false) {
      paginationComplete = true;
      terminationReason = "more_events_false";
      break;
    }

    if (moreEventsRaw !== true) {
      terminationReason =
        moreEventsRaw === undefined
          ? "more_events_missing_or_undefined"
          : "more_events_not_boolean";

      const error = new Error(
        `${config.name}: SportyBet did not provide a valid pagination completion signal. No incomplete archive was saved.`
      );

      error.paginationDiagnostics = {
        batchesCompleted,
        paginationComplete: false,
        paginationTerminationReason: terminationReason,
        batches,
        failedBatch,
        diagnostics,
        referenceRowsReceived
      };

      throw error;
    }

    if (!nextCursor) {
      terminationReason = "missing_cursor";

      const error = new Error(
        `${config.name}: pagination cursor was missing. No incomplete archive was saved.`
      );

      error.paginationDiagnostics = {
        batchesCompleted,
        paginationComplete: false,
        paginationTerminationReason: terminationReason,
        batches,
        failedBatch,
        diagnostics,
        referenceRowsReceived
      };

      throw error;
    }

    if (usedCursors.has(nextCursor)) {
      terminationReason = "repeated_cursor";

      const error = new Error(
        `${config.name}: pagination cursor was repeated. No incomplete archive was saved.`
      );

      error.paginationDiagnostics = {
        batchesCompleted,
        paginationComplete: false,
        paginationTerminationReason: terminationReason,
        batches,
        failedBatch,
        diagnostics,
        referenceRowsReceived
      };

      throw error;
    }

    usedCursors.add(nextCursor);
    cursor = nextCursor;

    if (batchNumber === MAX_BATCHES) {
      terminationReason = "max_batches_reached";
    }
  }

  if (!paginationComplete) {
    terminationReason =
      terminationReason || "max_batches_reached";

    const error = new Error(
      `${config.name}: pagination exceeded ${MAX_BATCHES} batches. No incomplete archive was saved.`
    );

    error.paginationDiagnostics = {
      batchesCompleted,
      paginationComplete,
      paginationTerminationReason: terminationReason,
      batches,
      failedBatch,
      diagnostics,
      referenceRowsReceived
    };

    throw error;
  }

  const events = Array.from(eventsById.values());

  const referenceGameDiagnostics = REFERENCE_GAMES.map(
    reference => {
      const rawRows = referenceRowsReceived.filter(
        row => row.requestedGameId === reference.gameId
      );

      const normalizedRows = events.filter(
        row => String(row.gameId || "") === reference.gameId
      );

      return {
        requestedGameId: reference.gameId,
        expectedHome: reference.expectedHome,
        expectedAway: reference.expectedAway,

        rawRowsReceived: rawRows.length,
        normalizedRowsRetained: normalizedRows.length,

        foundInRawResponse: rawRows.length > 0,
        foundAfterNormalization: normalizedRows.length > 0,

        rawRows,

        normalizedRows: normalizedRows.map(row => ({
          gameId: row.gameId,
          eventId: row.eventId,
          home: row.home,
          away: row.away,
          competition: row.competition,
          tournamentId: row.tournamentId,
          country: row.country,
          kickoff: row.kickoff,
          kickoffDate: row.kickoffDate
        }))
      };
    }
  );

  return {
    sport: sportKey,
    sportName: config.name,
    sportId: config.sportId,
    categoryId: config.categoryId || null,
    date,

    batchesCompleted,
    paginationComplete,
    paginationTerminationReason: terminationReason,

    totalEventRows: diagnostics.eventRowsReceived,
    uniqueEventIds: eventsById.size,

    duplicateEventRows: batches.reduce(
      (sum, batch) => sum + batch.duplicateRows,
      0
    ),

    diagnostics,
    referenceGameDiagnostics,
    batches,
    events
  };
}

/* -------------------------------------------------------
   SAVE HISTORICAL ARCHIVE
------------------------------------------------------- */

async function saveSportArchive(store, result) {
  const key =
    `results/${result.date}/${result.sport}.json`;

  let previous = null;

  try {
    previous = await store.get(
      key,
      { type: "json" }
    );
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
  const events = Array.from(merged.values());

  const referenceGameDiagnostics = REFERENCE_GAMES.map(
    reference => {
      const matches = events.filter(
        event =>
          String(event?.gameId || "") === reference.gameId
      );

      return {
        requestedGameId: reference.gameId,
        expectedHome: reference.expectedHome,
        expectedAway: reference.expectedAway,

        foundInSavedArchive: matches.length > 0,
        savedRecordCount: matches.length,

        records: matches.map(event => ({
          gameId: event.gameId,
          eventId: event.eventId,
          home: event.home,
          away: event.away,
          competition: event.competition,
          tournamentId: event.tournamentId,
          country: event.country,
          kickoff: event.kickoff,
          kickoffDate: event.kickoffDate
        }))
      };
    }
  );

  const record = {
    date: result.date,
    sport: result.sport,
    sportName: result.sportName,
    sportId: result.sportId,
    categoryId: result.categoryId,

    savedAt,
    savedAtISO: new Date(savedAt).toISOString(),

    paginationComplete: result.paginationComplete,
    paginationTerminationReason:
      result.paginationTerminationReason,

    paginationBatches: result.batches,

    totalUniqueEvents: events.length,

    diagnostics: result.diagnostics,
    referenceGameDiagnostics,

    events
  };

  await store.setJSON(key, record);

  return {
    key,
    savedEvents: record.totalUniqueEvents,
    savedAtISO: record.savedAtISO,
    referenceGameDiagnostics
  };
}

/* -------------------------------------------------------
   MAIN HISTORICAL FUNCTION
------------------------------------------------------- */

export const handler = async event => {
  const startedAt = Date.now();

  if (event.httpMethod !== "GET") {
    return jsonResponse(405, {
      ok: false,
      error: "Use GET to retrieve historical results."
    });
  }

  /* -----------------------------------------------
     VERIFY LOGIN AND APPROVAL BEFORE ANY WORK
  ----------------------------------------------- */

  const authorization = await authorizeRequest(event);

  if (!authorization.ok) {
    return authorization.response;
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

    const selectedSports = requested.includes("all")
      ? Object.keys(SPORTS)
      : [...new Set(requested)];

    const invalidSports = selectedSports.filter(
      sport => !Object.hasOwn(SPORTS, sport)
    );

    if (
      invalidSports.length > 0 ||
      selectedSports.length === 0
    ) {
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

    // Sequential requests reduce pressure on SportyBet.
    for (const sport of selectedSports) {
      try {
        const result = await fetchSportHistory(
          sport,
          date
        );

        const saved = await saveSportArchive(
          store,
          result
        );

        results.push({
          sport: result.sport,
          sportName: result.sportName,

          batchesCompleted: result.batchesCompleted,
          paginationComplete: result.paginationComplete,
          paginationTerminationReason:
            result.paginationTerminationReason,

          totalEventRows: result.totalEventRows,
          uniqueEventIds: result.uniqueEventIds,
          duplicateEventRows: result.duplicateEventRows,

          savedEvents: saved.savedEvents,
          savedAtISO: saved.savedAtISO,
          storageKey: saved.key,

          diagnostics: result.diagnostics,

          batches: result.batches,

          referenceGameDiagnostics: {
            fetched: result.referenceGameDiagnostics,
            saved: saved.referenceGameDiagnostics
          }
        });
      } catch (error) {
        errors.push({
          sport,
          error: error?.message || String(error),

          paginationDiagnostics:
            error?.paginationDiagnostics || null,

          failedBatch:
            error?.paginationDiagnostics?.failedBatch ||
            null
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
