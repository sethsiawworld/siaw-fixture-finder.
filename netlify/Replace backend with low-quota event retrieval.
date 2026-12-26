
const BASE_URL = "https://api.managebetcodes.app/v1";

const BOOKMAKERS = {
  sportybet_gh: "sportybet_gh",
  footballcom_gh: "football.com_gh"
};

const SPORTS = {
  football: "football",
  soccer: "football",
  basketball: "basketball",
  american_football: "american_football",
  baseball: "baseball",
  cricket: "cricket",
  ice_hockey: "ice_hockey",
  rugby_league: "rugby_league",
  rugby_union: "rugby_union",
  tennis: "tennis"
};

const PAGE_SIZE = 200;
const MAX_PAGES_PER_SELECTION = 10;
const REQUEST_TIMEOUT_MS = 9000;
const FUNCTION_BUDGET_MS = 22000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

function reply(statusCode, body) {
  return {
    statusCode,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  };
}

function parseInput(event) {
  let body = {};

  if (event.body) {
    try {
      body = JSON.parse(event.body);
    } catch {
      throw new Error("Request body must contain valid JSON.");
    }
  }

  const params = event.queryStringParameters || {};

  return {
    date: body.date || params.date,
    bookmakers: body.bookmakers || params.bookmakers || "both",
    sports: body.sports || params.sports || Object.keys(SPORTS)
  };
}

function normalizeBookmakers(value) {
  if (value === "both" || value === "all") {
    return Object.keys(BOOKMAKERS);
  }

  const list = Array.isArray(value)
    ? value
    : String(value).split(",");

  return [...new Set(
    list.map(item => String(item).trim())
      .filter(item => BOOKMAKERS[item])
  )];
}

function normalizeSports(value) {
  const list = Array.isArray(value)
    ? value
    : String(value).split(",");

  return [...new Set(
    list.map(item => SPORTS[String(item).trim().toLowerCase()])
      .filter(Boolean)
  )];
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function getErrorMessage(payload, fallback) {
  if (typeof payload?.error === "string") {
    return payload.error;
  }

  if (payload?.error?.message) {
    return payload.error.message;
  }

  if (payload?.message) {
    return payload.message;
  }

  return fallback;
}

function isQuotaError(status, payload, message) {
  const code = String(
    payload?.details?.code ||
    payload?.error?.code ||
    payload?.code ||
    ""
  ).toLowerCase();

  const text = String(message || "").toLowerCase();

  return status === 429 ||
    code === "search_quota_exhausted" ||
    code === "free_trial_exhausted" ||
    code === "regular_data_cap_reached" ||
    code === "api_quota_exhausted" ||
    /daily data limit|daily limit|quota exhausted|data cap|free_trial_exhausted|regular_data_cap_reached|search_quota_exhausted|plan_required/.test(text);
}

async function mbcRequest(path) {
  const apiKey = process.env.MBC_API_KEY;

  if (!apiKey) {
    throw new Error(
      "MBC_API_KEY is missing from Netlify environment variables."
    );
  }

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "X-API-Key": apiKey,
        "Accept": "application/json"
      }
    });

    const raw = await response.text();

    let payload = {};

    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      payload = { message: raw };
    }

    if (!response.ok) {
      const message = getErrorMessage(
        payload,
        `Manage Bet Codes returned HTTP ${response.status}.`
      );

      const error = new Error(message);

      error.status = response.status;
      error.payload = payload;
      error.quota = isQuotaError(
        response.status,
        payload,
        message
      );

      error.pageExpired =
        response.status === 409 ||
        String(payload?.details?.code || payload?.code || "")
          .toLowerCase() === "page_expired";

      throw error;
    }

    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function extractEvents(payload) {
  if (Array.isArray(payload?.events)) {
    return payload.events;
  }

  if (Array.isArray(payload?.data?.events)) {
    return payload.data.events;
  }

  if (Array.isArray(payload?.data)) {
    return payload.data;
  }

  if (Array.isArray(payload?.results)) {
    return payload.results.flatMap(result =>
      Array.isArray(result?.events) ? result.events : []
    );
  }

  return [];
}

function normalizeEvent(event, bookmaker, sport) {
  const home =
    event.home ||
    event.home_team ||
    event.homeTeam ||
    event.team_home ||
    event.home_name ||
    "";

  const away =
    event.away ||
    event.away_team ||
    event.awayTeam ||
    event.team_away ||
    event.away_name ||
    "";

  const kickoff =
    event.kickoff ||
    event.start_time ||
    event.startTime ||
    event.commence_time ||
    event.date ||
    event.starts_at ||
    "";

  const eventId =
    event.event_id ??
    event.id ??
    event.fixture_id ??
    event.eventId ??
    "";

  const leagueValue =
    event.league ||
    event.league_name ||
    event.competition ||
    event.tournament ||
    "";

  const leagueName =
    typeof leagueValue === "object"
      ? leagueValue.name || leagueValue.title || ""
      : leagueValue;

  const countryValue =
    event.country ||
    event.league_country ||
    event.competition_country ||
    "";

  const country =
    typeof countryValue === "object"
      ? countryValue.name || countryValue.title || ""
      : countryValue;

  return {
    event_id: String(eventId),
    id: String(eventId),
    bookmaker,
    sport,
    home: String(home).trim(),
    away: String(away).trim(),
    kickoff: String(kickoff),
    date: String(kickoff).slice(0, 10),
    league: String(leagueName).trim(),
    country: String(country).trim(),
    league_id: String(
      event.league_id ||
      event.tournament_id ||
      ""
    ),
    live: Boolean(event.live),
    raw: event
  };
}

function eventIdentity(event) {
  return [
    event.bookmaker,
    event.event_id,
    event.kickoff,
    event.home,
    event.away
  ].join("|");
}

function extractPagination(payload) {
  return {
    hasMore: Boolean(
      payload?.has_more ??
      payload?.pagination?.has_more ??
      payload?.meta?.has_more ??
      false
    ),

    nextOffset:
      payload?.next_offset ??
      payload?.pagination?.next_offset ??
      payload?.meta?.next_offset ??
      null,

    snapshot:
      payload?.snapshot ??
      payload?.pagination?.snapshot ??
      payload?.meta?.snapshot ??
      null
  };
}

async function fetchSelection(
  bookmaker,
  sport,
  date,
  deadline
) {
  const result = {
    bookmaker,
    sport,
    events: [],
    pages_loaded: 0,
    pages_requested: 0,
    complete: true,
    quota_exhausted: false,
    warnings: [],
    errors: []
  };

  let offset = 0;
  let snapshot = null;
  let page = 0;
  let restartUsed = false;

  const seen = new Set();

  while (page < MAX_PAGES_PER_SELECTION) {
    if (Date.now() >= deadline) {
      result.complete = false;

      result.warnings.push(
        `${bookmaker} / ${sport}: function time budget reached; remaining pages were not loaded.`
      );

      break;
    }

    const params = new URLSearchParams({
      bookmaker,
      sport,
      state: "all",
      limit: String(PAGE_SIZE),
      offset: String(offset)
    });

    if (snapshot) {
      params.set("snapshot", snapshot);
    }

    result.pages_requested++;

    try {
      const payload = await mbcRequest(
        `/events?${params.toString()}`
      );

      const rows = extractEvents(payload);

      result.pages_loaded++;

      for (const item of rows) {
        const event = normalizeEvent(
          item,
          bookmaker,
          sport
        );

        if (
          !event.event_id ||
          !event.home ||
          !event.away ||
          !event.kickoff
        ) {
          continue;
        }

        // The API's all-state list is filtered to the
        // user's selected calendar date here.
        if (event.date !== date) {
          continue;
        }

        const identity = eventIdentity(event);

        if (!seen.has(identity)) {
          seen.add(identity);
          result.events.push(event);
        }
      }

      const pagination = extractPagination(payload);

      if (!pagination.hasMore) {
        break;
      }

      const nextOffset = Number(pagination.nextOffset);

      if (
        !Number.isFinite(nextOffset) ||
        nextOffset <= offset
      ) {
        result.complete = false;

        result.warnings.push(
          `${bookmaker} / ${sport}: provider returned invalid pagination information.`
        );

        break;
      }

      offset = nextOffset;
      snapshot = pagination.snapshot || snapshot;
      page++;

    } catch (error) {
      if (error.quota) {
        result.quota_exhausted = true;
        result.complete = false;

        result.warnings.push(
          `${bookmaker} / ${sport}: provider data quota is exhausted.`
        );

        break;
      }

      if (error.pageExpired && !restartUsed) {
        // Restart once with a fresh snapshot.
        // Clear previous rows to avoid duplicate pages.
        restartUsed = true;
        offset = 0;
        snapshot = null;
        page = 0;
        result.events = [];
        seen.clear();

        continue;
      }

      result.complete = false;

      result.errors.push(
        `${bookmaker} / ${sport}: ${error.message}`
      );

      break;
    }
  }

  if (page >= MAX_PAGES_PER_SELECTION) {
    result.complete = false;

    result.warnings.push(
      `${bookmaker} / ${sport}: maximum page limit reached.`
    );
  }

  return result;
}

function cleanTeam(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(fc|afc|cf|sc|club|team)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function teamMarkers(value) {
  const text = String(value || "").toLowerCase();

  return {
    women: /\b(women|woman|ladies|w)\b/.test(text),
    youth: /\b(u\d{2}|under\s*\d{2}|youth|junior)\b/.test(text),
    reserve: /\b(reserves?|b team|ii)\b/.test(text)
  };
}

function compatibleMarkers(a, b) {
  const left = teamMarkers(a);
  const right = teamMarkers(b);

  return left.women === right.women &&
    left.youth === right.youth &&
    left.reserve === right.reserve;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const row = Array.from(
    { length: b.length + 1 },
    (_, index) => index
  );

  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;

    for (let j = 1; j <= b.length; j++) {
      const old = row[j];

      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1)
      );

      previous = old;
    }
  }

  return row[b.length];
}

function similarity(a, b) {
  const left = cleanTeam(a);
  const right = cleanTeam(b);

  if (!left || !right) return 0;
  if (left === right) return 1;

  return 1 -
    levenshtein(left, right) /
    Math.max(left.length, right.length);
}

function sameCompetition(a, b) {
  const leagueA = cleanTeam(a.league);
  const leagueB = cleanTeam(b.league);

  const countryA = cleanTeam(a.country);
  const countryB = cleanTeam(b.country);

  if (!leagueA || !leagueB) return false;
  if (leagueA !== leagueB) return false;

  if (
    countryA &&
    countryB &&
    countryA !== countryB
  ) {
    return false;
  }

  return true;
}

function sameKickoff(a, b) {
  if (!a.kickoff || !b.kickoff) return false;

  const timeA = Date.parse(a.kickoff);
  const timeB = Date.parse(b.kickoff);

  return Number.isFinite(timeA) &&
    Number.isFinite(timeB) &&
    timeA === timeB;
}

function comparePair(a, b) {
  if (a.sport !== b.sport) return null;
  if (a.bookmaker === b.bookmaker) return null;
  if (!sameKickoff(a, b)) return null;

  const homeScore = similarity(a.home, b.home);
  const awayScore = similarity(a.away, b.away);

  const markersMatch =
    compatibleMarkers(a.home, b.home) &&
    compatibleMarkers(a.away, b.away);

  if (!markersMatch) return null;

  const correctOrder =
    homeScore >= 0.82 &&
    awayScore >= 0.82;

  const reverseOrder =
    similarity(a.home, b.away) >= 0.82 &&
    similarity(a.away, b.home) >= 0.82;

  if (!correctOrder && !reverseOrder) return null;

  if (
    !a.event_id ||
    !b.event_id ||
    a.event_id === b.event_id
  ) {
    return null;
  }

  const competitionMatch = sameCompetition(a, b);

  const pair = {
    sport: a.sport,
    date: a.date,
    kickoff: a.kickoff,
    home_a: a.home,
    away_a: a.away,
    home_b: b.home,
    away_b: b.away,
    bookmaker_a: a.bookmaker,
    bookmaker_b: b.bookmaker,
    event_id_a: a.event_id,
    event_id_b: b.event_id,
    league_a: a.league,
    league_b: b.league,
    country_a: a.country,
    country_b: b.country,
    home_similarity: homeScore,
    away_similarity: awayScore,
    same_competition: competitionMatch
  };

  if (reverseOrder) {
    return {
      ...pair,
      status: "review",
      reason: "Team order is reversed."
    };
  }

  if (competitionMatch) {
    return {
      ...pair,
      status: "verified",
      reason: "Same sport, kickoff, team order and competition."
    };
  }

  return {
    ...pair,
    status: "review",
    reason: "Teams and kickoff match, but competition identity needs review."
  };
}

function compareFixtures(fixtures) {
  const verified = [];
  const potential = [];
  const review = [];

  const sporty = fixtures.filter(
    event => event.bookmaker === "sportybet_gh"
  );

  const football = fixtures.filter(
    event => event.bookmaker === "footballcom_gh"
  );

  const seen = new Set();

  for (const a of sporty) {
    for (const b of football) {
      const pair = comparePair(a, b);

      if (!pair) continue;

      const identity = [
        pair.event_id_a,
        pair.event_id_b,
        pair.kickoff
      ].join("|");

      if (seen.has(identity)) continue;
      seen.add(identity);

      if (pair.status === "verified") {
        verified.push(pair);
      } else if (pair.status === "review") {
        review.push(pair);
      } else {
        potential.push(pair);
      }
    }
  }

  return { verified, potential, review };
}

export const handler = async function(event) {
  if (event.httpMethod === "OPTIONS") {
    return reply(200, { success: true });
  }

  if (!["GET", "POST"].includes(event.httpMethod)) {
    return reply(405, {
      success: false,
      error: "Method not allowed."
    });
  }

  const startedAt = Date.now();
  const deadline = startedAt + FUNCTION_BUDGET_MS;

  try {
    const input = parseInput(event);

    if (!validDate(input.date)) {
      return reply(400, {
        success: false,
        error: "A valid date in YYYY-MM-DD format is required."
      });
    }

    const bookmakers = normalizeBookmakers(input.bookmakers);
    const sports = normalizeSports(input.sports);

    if (!bookmakers.length) {
      return reply(400, {
        success: false,
        error: "Select SportyBet Ghana, Football.com Ghana, or both."
      });
    }

    if (!sports.length) {
      return reply(400, {
        success: false,
        error: "Select at least one supported sport."
      });
    }

    if (!process.env.MBC_API_KEY) {
      return reply(500, {
        success: false,
        error: "MBC_API_KEY is not configured in Netlify."
      });
    }

    const taskResults = [];
    const totalTasks = bookmakers.length * sports.length;

    // One event-list request per bookmaker and sport
    // before pagination. Stop if quota is exhausted.
    for (const bookmaker of bookmakers) {
      for (const sport of sports) {
        if (Date.now() >= deadline) break;

        const result = await fetchSelection(
          bookmaker,
          sport,
          input.date,
          deadline
        );

        taskResults.push(result);

        if (result.quota_exhausted) {
          break;
        }
      }

      if (taskResults.some(item => item.quota_exhausted)) {
        break;
      }
    }

    const fixtureMap = new Map();

    for (const result of taskResults) {
      for (const fixture of result.events) {
        fixtureMap.set(eventIdentity(fixture), fixture);
      }
    }

    const fixtures = [...fixtureMap.values()];

    const comparisonPerformed =
      bookmakers.includes("sportybet_gh") &&
      bookmakers.includes("footballcom_gh");

    const comparison = comparisonPerformed
      ? compareFixtures(fixtures)
      : {
          verified: [],
          potential: [],
          review: []
        };

    const searchesRequested = taskResults.reduce(
      (sum, item) => sum + item.pages_requested,
      0
    );

    const searchesCompleted = taskResults.reduce(
      (sum, item) => sum + item.pages_loaded,
      0
    );

    const searchesFailed = taskResults.reduce(
      (sum, item) => sum + item.errors.length,
      0
    );

    const warnings = [
      ...new Set(taskResults.flatMap(item => item.warnings))
    ];

    const errors = [
      ...new Set(taskResults.flatMap(item => item.errors))
    ];

    const complete =
      taskResults.length === totalTasks &&
      taskResults.every(item => item.complete) &&
      !taskResults.some(item => item.quota_exhausted);

    return reply(200, {
      success: true,
      date: input.date,

      selected_bookmakers: bookmakers,
      selected_sports: sports,

      total_fixtures: fixtures.length,
      verified_count: comparison.verified.length,
      potential_count: comparison.potential.length,
      review_count: comparison.review.length,

      searches_requested: searchesRequested,
      searches_completed: searchesCompleted,
      searches_failed: searchesFailed,

      comparison_performed: comparisonPerformed,
      complete,

      verified: comparison.verified,
      potential: comparison.potential,
      review: comparison.review,

      fixtures,
      response: fixtures,
      data: fixtures,

      task_results: taskResults.map(item => ({
        bookmaker: item.bookmaker,
        sport: item.sport,
        pages_requested: item.pages_requested,
        pages_loaded: item.pages_loaded,
        fixture_count: item.events.length,
        quota_exhausted: item.quota_exhausted,
        complete: item.complete
      })),

      warnings,
      errors,

      scan_duration_ms: Date.now() - startedAt,
      archive_enabled: false
    });

  } catch (error) {
    return reply(500, {
      success: false,
      error: error.message || "Unexpected backend error.",
      archive_enabled: false
    });
  }
};
