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

const CATALOGUE_LIMIT = 200;
const EVENT_LIMIT = 50;
const CONCURRENCY = 2;
const MAX_RETRIES = 1;
const MAX_CATALOGUE_PAGES = 20;
const MAX_EVENT_PAGES = 100;

function reply(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    },
    body: JSON.stringify(data)
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function retryDelay(response, attempt) {
  const retryAfter = response?.headers?.get("Retry-After");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(15000, Math.max(1000, seconds * 1000));
    }

    const dateDelay = Date.parse(retryAfter) - Date.now();

    if (Number.isFinite(dateDelay) && dateDelay > 0) {
      return Math.min(15000, Math.max(1000, dateDelay));
    }
  }

  return attempt === 0 ? 1200 : 2500;
}

async function requestJson(path, apiKey, options = {}) {
  const method = options.method || "GET";

  const headers = {
    "X-API-Key": apiKey,
    "Accept": "application/json",
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let response;

    try {
      response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers,
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {})
      });
    } catch (error) {
      if (attempt < MAX_RETRIES) {
        await sleep(1000);
        continue;
      }

      throw new Error(
        `Provider network request failed: ${
          error?.message || "Connection error"
        }`
      );
    }

    const raw = await response.text();

    let data;

    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error("The provider returned invalid JSON.");
    }

    if (response.ok) {
      return data;
    }

    const retryable =
      response.status === 429 ||
      [500, 502, 503, 504].includes(response.status);

    if (retryable && attempt < MAX_RETRIES) {
      await sleep(retryDelay(response, attempt));
      continue;
    }

    const message =
      data?.error?.message ??
      data?.message ??
      data?.error ??
      `Provider HTTP ${response.status}`;

    const error = new Error(String(message));

    error.status = response.status;
    error.code =
      data?.error?.code ??
      data?.code ??
      data?.error_code ??
      null;

    throw error;
  }

  throw new Error("Provider request failed after retry.");
}

function validDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function clean(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const previous = Array.from(
    { length: b.length + 1 },
    (_, i) => i
  );

  for (let i = 1; i <= a.length; i++) {
    const current = [i];

    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;

      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost
      );
    }

    for (let j = 0; j <= b.length; j++) {
      previous[j] = current[j];
    }
  }

  return 1 - previous[b.length] /
    Math.max(a.length, b.length);
}

function tokenSimilarity(a, b) {
  const A = new Set(a.split(" ").filter(Boolean));
  const B = new Set(b.split(" ").filter(Boolean));

  if (!A.size || !B.size) return 0;

  let common = 0;

  for (const token of A) {
    if (B.has(token)) common++;
  }

  const overlap = common / Math.max(A.size, B.size);
  const containment = common / Math.min(A.size, B.size);

  return Math.max(overlap, containment * 0.90);
}

function teamInfo(value) {
  const original = clean(value);

  const women =
    /\b(women|woman|ladies|female|w)\b/.test(original);

  const men =
    /\b(men|man|male)\b/.test(original);

  const youth =
    /\b(u ?1[0-9]|u ?2[0-3]|under ?1[0-9]|under ?2[0-3]|youth|junior|academy|reserves?|ii|iii|iv)\b/.test(original);

  const normalized = original
    .replace(/\b(women|woman|ladies|female|men|man|male|w)\b/g, " ")
    .replace(/\b(fc|cf|afc|sc|club|football club)\b/g, " ")
    .replace(/\b(u ?1[0-9]|u ?2[0-3]|under ?1[0-9]|under ?2[0-3]|youth|junior|academy|reserves?|ii|iii|iv)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return { normalized, women, men, youth };
}

function genderInfo(league) {
  const value = clean(league);

  return {
    women: /\b(women|woman|ladies|female)\b/.test(value),
    men: /\b(men|male)\b/.test(value)
  };
}

function teamScore(first, second, league) {
  const a = teamInfo(first);
  const b = teamInfo(second);
  const gender = genderInfo(league);

  if (!a.normalized || !b.normalized) return 0;

  if (a.youth !== b.youth) return 0;

  if (a.women && b.men) return 0;
  if (a.men && b.women) return 0;

  if (
    a.women !== b.women &&
    a.men !== b.men &&
    !gender.women &&
    !gender.men
  ) {
    return 0;
  }

  if (a.normalized === b.normalized) return 1;

  return Math.max(
    similarity(a.normalized, b.normalized),
    tokenSimilarity(a.normalized, b.normalized)
  );
}

function leagueKey(value) {
  return clean(value)
    .replace(/\b(league|division|championship|cup)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Retrieve every available league-catalogue page.
async function getLeagueCatalogue(bookmaker, sport, apiKey) {
  const all = [];

  let offset = 0;
  let snapshot = null;
  let warning = null;
  let metadata = {};
  let pagesRetrieved = 0;

  for (let page = 0; page < MAX_CATALOGUE_PAGES; page++) {
    const params = new URLSearchParams({
      bookmaker,
      sport,
      limit: String(CATALOGUE_LIMIT),
      offset: String(offset)
    });

    if (snapshot) {
      params.set("snapshot", snapshot);
    }

    let data;

    try {
      data = await requestJson(
        `/leagues?${params.toString()}`,
        apiKey
      );
    } catch (error) {
      warning =
        `League catalogue unavailable for ${bookmaker}/${sport}: ` +
        error.message;

      break;
    }

    if (!Array.isArray(data.leagues)) {
      warning =
        `League catalogue returned an unexpected format for ${bookmaker}/${sport}.`;

      break;
    }

    pagesRetrieved++;

    metadata = {
      source: data.source ?? null,
      coverage: data.coverage ?? null,
      window_days: data.window_days ?? null,
      index_age_seconds: data.index_age_seconds ?? null
    };

    all.push(...data.leagues);

    if (!data.has_more) {
      break;
    }

    if (
      data.next_offset === null ||
      data.next_offset === undefined
    ) {
      warning =
        `The league catalogue reported more pages but did not provide next_offset for ${bookmaker}/${sport}.`;

      break;
    }

    const nextSnapshot = data.snapshot ?? snapshot;
    const nextOffset = Number(data.next_offset);

    if (
      !Number.isFinite(nextOffset) ||
      nextOffset <= offset
    ) {
      warning =
        `The league catalogue returned an invalid pagination offset for ${bookmaker}/${sport}.`;

      break;
    }

    snapshot = nextSnapshot;
    offset = nextOffset;

    if (page === MAX_CATALOGUE_PAGES - 1) {
      warning =
        `League catalogue pagination safety limit reached for ${bookmaker}/${sport}.`;
    }
  }

  return {
    leagues: all,
    warning,
    metadata,
    pages_retrieved: pagesRetrieved
  };
}

function resolveLeague(eventLeague, catalogue) {
  const target = leagueKey(eventLeague);

  if (!target) {
    return {
      country: null,
      leagueId: null,
      certainty: "missing",
      reason: "Event competition name is missing"
    };
  }

  const exact = catalogue.filter(item =>
    leagueKey(item.name ?? item.league_name ?? "") === target
  );

  if (exact.length === 1) {
    return {
      country: clean(exact[0].country),
      leagueId: exact[0].league_id ?? null,
      certainty: "exact",
      reason: "Unique exact competition found in provider league catalogue"
    };
  }

  if (exact.length > 1) {
    const countries = [
      ...new Set(
        exact.map(item => clean(item.country)).filter(Boolean)
      )
    ];

    if (countries.length === 1 && countries[0]) {
      return {
        country: countries[0],
        leagueId: null,
        certainty: "country-only",
        reason: "Several catalogue entries share the name and country"
      };
    }

    return {
      country: null,
      leagueId: null,
      certainty: "ambiguous",
      reason: "Competition name exists in multiple countries"
    };
  }

  const near = catalogue
    .map(item => ({
      item,
      score: similarity(
        target,
        leagueKey(item.name ?? item.league_name ?? "")
      )
    }))
    .filter(x => x.score >= 0.90)
    .sort((a, b) => b.score - a.score);

  if (near.length === 1) {
    return {
      country: clean(near[0].item.country),
      leagueId: near[0].item.league_id ?? null,
      certainty: "approximate",
      reason: "Competition name is similar but not an exact catalogue match"
    };
  }

  return {
    country: null,
    leagueId: null,
    certainty: "unknown",
    reason: "Competition could not be resolved in the league catalogue"
  };
}

function eventKickoff(event) {
  const value =
    event.kickoff ??
    event.start_time ??
    event.startTime ??
    event.date ??
    null;

  if (!value) return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? null
    : date.toISOString();
}

function normalizeEvent(
  event,
  bookmaker,
  sport,
  catalogue,
  leagueHint = null
) {
  const home = String(
    event.home ?? event.home_team ?? ""
  ).trim();

  const away = String(
    event.away ?? event.away_team ?? ""
  ).trim();

  const kickoff = eventKickoff(event);

  const league = String(
    event.league ??
    event.league_name ??
    event.competition ??
    leagueHint?.name ??
    ""
  ).trim();

  let resolved = resolveLeague(league, catalogue);

  if (leagueHint?.league_id) {
    resolved = {
      country: clean(leagueHint.country),
      leagueId: leagueHint.league_id,
      certainty: "exact",
      reason: "Fixture returned by an exact provider league_id search"
    };
  }

  return {
    id: String(event.event_id ?? event.id ?? ""),
    bookmaker,
    sport,
    home,
    away,
    league,
    country: resolved.country || null,
    league_id: resolved.leagueId,
    league_certainty: resolved.certainty,
    league_reason: resolved.reason,
    kickoff,
    date: kickoff ? kickoff.slice(0, 10) : null,
    confidence: event.confidence ?? null,
    bookable: event.bookable ?? null,
    live: event.live ?? false
  };
}

function extractQueryResult(payload) {
  if (
    Array.isArray(payload.results) &&
    payload.results.length
  ) {
    return payload.results[0];
  }

  return payload;
}

function extractEvents(result) {
  if (Array.isArray(result.events)) {
    return result.events;
  }

  if (Array.isArray(result.fixtures)) {
    return result.fixtures;
  }

  return [];
}

function isExpiredPage(error) {
  return (
    error?.status === 409 ||
    error?.code === "page_expired" ||
    /page_expired/i.test(error?.message || "")
  );
}

// Automatically retrieve every page for one exact league.
async function searchOneLeague(
  bookmaker,
  sport,
  date,
  apiKey,
  league,
  catalogue
) {
  const allEvents = [];
  const warnings = [];

  let offset = 0;
  let snapshot = null;
  let pageCount = 0;
  let restartCount = 0;
  let completed = false;

  while (pageCount < MAX_EVENT_PAGES) {
    const query = {
      league: league.league_id,
      from: date,
      to: date,
      limit: EVENT_LIMIT,
      offset
    };

    if (snapshot) {
      query.snapshot = snapshot;
    }

    let payload;

    try {
      payload = await requestJson(
        "/events/search",
        apiKey,
        {
          method: "POST",
          body: {
            bookmaker,
            sport,
            queries: [query],
            include_markets: false,
            include_unbookable: false,
            detail: "compact"
          }
        }
      );
    } catch (error) {
      if (isExpiredPage(error) && restartCount < 1) {
        restartCount++;
        offset = 0;
        snapshot = null;
        pageCount = 0;
        allEvents.length = 0;
        continue;
      }

      warnings.push(
        `${league.name}: ${error.message}`
      );

      break;
    }

    const result = extractQueryResult(payload);
    const pageEvents = extractEvents(result);

    for (const event of pageEvents) {
      const normalized = normalizeEvent(
        event,
        bookmaker,
        sport,
        catalogue,
        league
      );

      if (normalized.home && normalized.away) {
        allEvents.push(normalized);
      }
    }

    pageCount++;

    const hasMore =
      result.has_more ??
      payload.has_more ??
      false;

    if (!hasMore) {
      completed = true;
      break;
    }

    const nextOffset =
      result.next_offset ??
      payload.next_offset;

    const nextSnapshot =
      result.snapshot ??
      payload.snapshot ??
      snapshot;

    if (
      nextOffset === null ||
      nextOffset === undefined ||
      !nextSnapshot
    ) {
      warnings.push(
        `${league.name}: the provider reported more fixtures but did not provide the required next_offset and snapshot. Pagination stopped safely.`
      );

      break;
    }

    const numericOffset = Number(nextOffset);

    if (
      !Number.isFinite(numericOffset) ||
      numericOffset <= offset
    ) {
      warnings.push(
        `${league.name}: invalid pagination offset returned by provider.`
      );

      break;
    }

    offset = numericOffset;
    snapshot = nextSnapshot;
  }

  if (pageCount >= MAX_EVENT_PAGES && !completed) {
    warnings.push(
      `${league.name}: maximum event-page safety limit reached.`
    );
  }

  return {
    events: allEvents,
    pages: pageCount,
    completed,
    warnings
  };
}

async function runTasks(tasks, concurrency) {
  const results = new Array(tasks.length);
  let next = 0;

  async function worker() {
    while (true) {
      const index = next++;

      if (index >= tasks.length) return;

      try {
        results[index] = await tasks[index]();
      } catch (error) {
        results[index] = {
          error: error?.message ?? "Search failed"
        };
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, tasks.length) },
      () => worker()
    )
  );

  return results;
}

// Search every catalogue league with a valid league_id.
// The provider's from/to event filters control the requested date.
// Catalogue kickoff metadata is deliberately NOT used to skip leagues.
async function searchOne(bookmakerKey, sportKey, date, apiKey) {
  const bookmaker = BOOKMAKERS[bookmakerKey];
  const sport = SPORTS[sportKey];

  const catalogueResult = await getLeagueCatalogue(
    bookmaker,
    sport,
    apiKey
  );

  const catalogue = catalogueResult.leagues;

  const usableLeagues = catalogue.filter(league =>
    league.league_id !== null &&
    league.league_id !== undefined &&
    String(league.league_id).trim() !== ""
  );

  const tasks = usableLeagues.map(league => () =>
    searchOneLeague(
      bookmaker,
      sport,
      date,
      apiKey,
      league,
      catalogue
    )
  );

  const leagueResults = await runTasks(
    tasks,
    CONCURRENCY
  );

  const events = [];
  const warnings = [];
  const leagueDetails = [];

  if (catalogueResult.warning) {
    warnings.push(catalogueResult.warning);
  }

  if (catalogue.length === 0) {
    warnings.push(
      `No leagues were returned by the provider catalogue for ${bookmaker}/${sport}.`
    );
  } else if (usableLeagues.length === 0) {
    warnings.push(
      `The provider returned ${catalogue.length} catalogue entries, but none contained a usable league_id.`
    );
  }

  let leagueSearchesCompleted = 0;
  let leagueSearchesFailed = 0;

  for (let i = 0; i < leagueResults.length; i++) {
    const result = leagueResults[i];
    const league = usableLeagues[i];

    if (!result || result.error) {
      leagueSearchesFailed++;

      const message =
        `${league?.name ?? "Unknown league"}: ` +
        (result?.error ?? "League search failed");

      warnings.push(message);

      leagueDetails.push({
        league: league?.name ?? null,
        league_id: league?.league_id ?? null,
        status: "failed",
        fixtures: 0,
        pages: 0,
        error: result?.error ?? "League search failed"
      });

      continue;
    }

    if (result.completed) {
      leagueSearchesCompleted++;
    } else {
      leagueSearchesFailed++;
    }

    events.push(...result.events);
    warnings.push(...result.warnings);

    leagueDetails.push({
      league: league.name ?? null,
      league_id: league.league_id,
      status: result.completed ? "completed" : "incomplete",
      fixtures: result.events.length,
      pages: result.pages,
      warnings: result.warnings
    });
  }

  const pageCount = leagueResults.reduce(
    (sum, result) => sum + (result?.pages || 0),
    0
  );

  if (usableLeagues.length > 0 && events.length === 0) {
    warnings.push(
      `The provider catalogue supplied ${usableLeagues.length} searchable leagues for ${bookmaker}/${sport}, but no usable fixtures were returned for ${date}.`
    );
  }

  return {
    bookmaker: bookmakerKey,
    sport: sportKey,
    count: events.length,
    catalogue_count: catalogue.length,
    catalogue_pages_retrieved: catalogueResult.pages_retrieved,
    leagues_searched: usableLeagues.length,
    league_searches_completed: leagueSearchesCompleted,
    league_searches_failed: leagueSearchesFailed,
    pages_retrieved: pageCount,
    catalogue_metadata: catalogueResult.metadata,
    catalogue_warning: catalogueResult.warning,
    league_details: leagueDetails,
    warnings,
    events
  };
}

function competitionComparison(a, b) {
  const nameA = leagueKey(a.league);
  const nameB = leagueKey(b.league);

  if (!nameA || !nameB) {
    return {
      match: false,
      verified: false,
      reason: "Competition information is missing"
    };
  }

  const score = Math.max(
    similarity(nameA, nameB),
    tokenSimilarity(nameA, nameB)
  );

  if (score < 0.88) {
    return {
      match: false,
      verified: false,
      reason: "Competition names differ"
    };
  }

  if (a.country && b.country && a.country !== b.country) {
    return {
      match: false,
      verified: false,
      reason: "Competition countries differ"
    };
  }

  const countryConfirmed =
    Boolean(a.country && b.country && a.country === b.country);

  const exactNames = nameA === nameB;

  const catalogueConfirmed =
    a.league_certainty === "exact" &&
    b.league_certainty === "exact";

  return {
    match: true,
    verified: exactNames && countryConfirmed && catalogueConfirmed,
    reason: countryConfirmed
      ? "Competition name and country agree"
      : "Competition country is not confirmed"
  };
}

function comparePair(a, b) {
  if (a.sport !== b.sport) return null;
  if (!a.date || a.date !== b.date) return null;
  if (!a.kickoff || a.kickoff !== b.kickoff) return null;
  if (!a.id || !b.id || a.id === b.id) return null;

  const competition = competitionComparison(a, b);

  const homeScore = teamScore(a.home, b.home, a.league);
  const awayScore = teamScore(a.away, b.away, a.league);

  const reverseHome = teamScore(a.home, b.away, a.league);
  const reverseAway = teamScore(a.away, b.home, a.league);

  const direct = (homeScore + awayScore) / 2;
  const reverse = (reverseHome + reverseAway) / 2;

  const result = {
    sport: a.sport,
    date: a.date,
    kickoff: a.kickoff,
    first: {
      bookmaker: a.bookmaker,
      eventId: a.id,
      home: a.home,
      away: a.away,
      league: a.league,
      country: a.country
    },
    second: {
      bookmaker: b.bookmaker,
      eventId: b.id,
      home: b.home,
      away: b.away,
      league: b.league,
      country: b.country
    },
    homeSimilarity: Number(homeScore.toFixed(3)),
    awaySimilarity: Number(awayScore.toFixed(3)),
    reverseSimilarity: Number(reverse.toFixed(3)),
    confidence: Number(direct.toFixed(3)),
    competitionReason: competition.reason
  };

  if (
    reverse > direct &&
    reverseHome >= 0.68 &&
    reverseAway >= 0.68
  ) {
    return {
      ...result,
      status: "review",
      reason: "Possible match, but home and away order is reversed"
    };
  }

  if (!competition.match) {
    if (homeScore >= 0.68 && awayScore >= 0.68) {
      return {
        ...result,
        status: "review",
        reason: competition.reason
      };
    }

    return null;
  }

  if (homeScore >= 0.90 && awayScore >= 0.90) {
    if (competition.verified) {
      return {
        ...result,
        status: "verified",
        reason: "Both teams, exact competition identity, country, date, kickoff and home-away order agree; event IDs are distinct"
      };
    }

    return {
      ...result,
      status: "potential",
      reason: "Strong fixture match, but competition identity is not fully confirmed"
    };
  }

  if (homeScore >= 0.72 && awayScore >= 0.72) {
    return {
      ...result,
      status: "potential",
      reason: "Likely team-name variations; further confirmation is required"
    };
  }

  if (homeScore >= 0.50 || awayScore >= 0.50) {
    return {
      ...result,
      status: "review",
      reason: "Partial team-name similarity; manual review required"
    };
  }

  return null;
}

function compareFixtures(fixtures) {
  const sporty = fixtures.filter(
    x => x.bookmaker === "sportybet_gh"
  );

  const footballcom = fixtures.filter(
    x => x.bookmaker === "footballcom_gh"
  );

  const verified = [];
  const potential = [];
  const review = [];

  for (const a of sporty) {
    for (const b of footballcom) {
      if (a.sport !== b.sport) continue;

      const match = comparePair(a, b);

      if (!match) continue;

      if (match.status === "verified") {
        verified.push(match);
      } else if (match.status === "potential") {
        potential.push(match);
      } else {
        review.push(match);
      }
    }
  }

  const sort = (a, b) =>
    a.date.localeCompare(b.date) ||
    a.kickoff.localeCompare(b.kickoff) ||
    b.confidence - a.confidence;

  verified.sort(sort);
  potential.sort(sort);
  review.sort(sort);

  return { verified, potential, review };
}

export const handler = async function(event) {
  if (event.httpMethod === "OPTIONS") {
    return reply(200, { ok: true });
  }

  if (event.httpMethod !== "POST") {
    return reply(405, {
      ok: false,
      error: "Only POST requests are accepted."
    });
  }

  const apiKey = process.env.MBC_API_KEY;

  if (!apiKey) {
    return reply(500, {
      ok: false,
      error: "MBC_API_KEY is missing from Netlify environment variables."
    });
  }

  let body;

  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return reply(400, {
      ok: false,
      error: "Invalid JSON request body."
    });
  }

  const date = body.date;

  if (!validDate(date)) {
    return reply(400, {
      ok: false,
      error: "A valid date in YYYY-MM-DD format is required."
    });
  }

  const requestedBookmakers = Array.isArray(body.bookmakers)
    ? body.bookmakers
    : body.bookmaker
      ? [body.bookmaker]
      : [];

  const bookmakers = [
    ...new Set(requestedBookmakers)
  ].filter(key =>
    Object.prototype.hasOwnProperty.call(BOOKMAKERS, key)
  );

  if (!bookmakers.length) {
    return reply(400, {
      ok: false,
      error: "Select SportyBet Ghana, Football.com Ghana, or both."
    });
  }

  const requestedSports = Array.isArray(body.sports)
    ? body.sports
    : body.sport
      ? [body.sport]
      : Object.keys(SPORTS);

  const sports = [
    ...new Set(requestedSports)
  ]
    .filter(key =>
      Object.prototype.hasOwnProperty.call(SPORTS, key)
    )
    .filter(key => key !== "soccer");

  if (!sports.length) {
    return reply(400, {
      ok: false,
      error: "Select at least one sport."
    });
  }

  const tasks = [];

  for (const bookmaker of bookmakers) {
    for (const sport of sports) {
      tasks.push(() =>
        searchOne(bookmaker, sport, date, apiKey)
      );
    }
  }

  const results = await runTasks(tasks, CONCURRENCY);

  const fixtures = [];
  const errors = [];
  const warnings = [];

  const providerCounts = {};
  const catalogueCounts = {};
  const cataloguePageCounts = {};
  const leagueSearchCounts = {};
  const leagueSearchCompletedCounts = {};
  const leagueSearchFailedCounts = {};
  const pageCounts = {};
  const coverageDetails = {};
  const leagueSearchDetails = {};

  for (const result of results) {
    if (!result) continue;

    if (result.error) {
      errors.push(result.error);
      continue;
    }

    fixtures.push(...result.events);

    const key = `${result.bookmaker}:${result.sport}`;

    providerCounts[key] = result.count;
    catalogueCounts[key] = result.catalogue_count;
    cataloguePageCounts[key] = result.catalogue_pages_retrieved;

    leagueSearchCounts[key] = result.leagues_searched;

    leagueSearchCompletedCounts[key] =
      result.league_searches_completed;

    leagueSearchFailedCounts[key] =
      result.league_searches_failed;

    pageCounts[key] = result.pages_retrieved;

    coverageDetails[key] = {
      ...result.catalogue_metadata,
      catalogue_pages_retrieved: result.catalogue_pages_retrieved,
      leagues_found: result.catalogue_count,
      leagues_searched: result.leagues_searched,
      league_searches_completed: result.league_searches_completed,
      league_searches_failed: result.league_searches_failed
    };

    leagueSearchDetails[key] = result.league_details;

    warnings.push(...result.warnings);
  }

  const unique = new Map();

  for (const item of fixtures) {
    const key = [
      item.bookmaker,
      item.sport,
      item.id,
      item.kickoff,
      clean(item.home),
      clean(item.away)
    ].join("|");

    if (!unique.has(key)) {
      unique.set(key, item);
    }
  }

  const allFixtures = [...unique.values()];

  const bothSelected =
    bookmakers.includes("sportybet_gh") &&
    bookmakers.includes("footballcom_gh");

  const comparison = bothSelected
    ? compareFixtures(allFixtures)
    : { verified: [], potential: [], review: [] };

  const visibleErrors = [
    ...errors,
    ...warnings.map(message => `Provider warning: ${message}`)
  ];

  const totalLeagueSearches = Object.values(
    leagueSearchCounts
  ).reduce((sum, value) => sum + value, 0);

  const totalLeagueSearchesCompleted = Object.values(
    leagueSearchCompletedCounts
  ).reduce((sum, value) => sum + value, 0);

  const totalLeagueSearchesFailed = Object.values(
    leagueSearchFailedCounts
  ).reduce((sum, value) => sum + value, 0);

  const totalPagesRetrieved = Object.values(
    pageCounts
  ).reduce((sum, value) => sum + value, 0);

  return reply(200, {
    ok: true,
    date,

    selected_bookmakers: bookmakers,
    selected_sports: sports,
    comparison_performed: bothSelected,

    searches_requested: tasks.length,
    searches_completed: results.filter(
      x => x && !x.error
    ).length,
    searches_failed: errors.length,

    total_fixtures: allFixtures.length,

    bookmaker_counts: {
      sportybet_gh: allFixtures.filter(
        x => x.bookmaker === "sportybet_gh"
      ).length,
      footballcom_gh: allFixtures.filter(
        x => x.bookmaker === "footballcom_gh"
      ).length
    },

    provider_counts: providerCounts,

    catalogue_counts: catalogueCounts,
    catalogue_pages_retrieved: cataloguePageCounts,

    league_search_counts: leagueSearchCounts,
    league_searches_completed: leagueSearchCompletedCounts,
    league_searches_failed: leagueSearchFailedCounts,

    pages_retrieved: pageCounts,

    diagnostics: {
      total_leagues_searched: totalLeagueSearches,
      total_league_searches_completed: totalLeagueSearchesCompleted,
      total_league_searches_failed: totalLeagueSearchesFailed,
      total_event_pages_retrieved: totalPagesRetrieved
    },

    coverage_details: coverageDetails,
    league_search_details: leagueSearchDetails,

    verified_count: comparison.verified.length,
    potential_count: comparison.potential.length,
    review_count: comparison.review.length,

    fixtures: allFixtures,
    verified: comparison.verified,
    potential: comparison.potential,
    review: comparison.review,

    errors: visibleErrors,
    warnings
  });
};
