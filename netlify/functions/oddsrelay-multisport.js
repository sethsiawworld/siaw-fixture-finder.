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

// Provider limits:
// - Maximum 20 queries per request.
// - Maximum 200 events per request.
// - We request 10 events per league query.
const CATALOGUE_LIMIT = 200;
const QUERY_BATCH_SIZE = 20;
const EVENT_LIMIT = 10;
const MAX_CATALOGUE_PAGES = 20;
const MAX_EVENT_PAGES = 20;

// Leave time for Netlify to serialize and return the response.
// This is a safety budget, not a guarantee of Netlify's plan limit.
const FUNCTION_BUDGET_MS = 7600;
const REQUEST_TIMEOUT_MS = 3200;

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

function remainingTime(deadline) {
  return Math.max(0, deadline - Date.now());
}

function makeError(message, status = null, code = null) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function requestJson(path, apiKey, options = {}, deadline) {
  const remaining = remainingTime(deadline);

  if (remaining < 250) {
    throw makeError("Function time budget reached before provider request.");
  }

  const timeout = Math.min(REQUEST_TIMEOUT_MS, remaining - 100);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      method: options.method || "GET",
      headers: {
        "X-API-Key": apiKey,
        "Accept": "application/json",
        "Content-Type": "application/json"
      },
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
      signal: controller.signal
    });

    const raw = await response.text();

    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw makeError(
        `Provider returned invalid JSON (HTTP ${response.status}).`,
        response.status
      );
    }

    if (response.ok) return data;

    const message =
      data?.error?.message ??
      data?.message ??
      data?.error ??
      `Provider HTTP ${response.status}`;

    throw makeError(
      String(message),
      response.status,
      data?.error?.code ??
      data?.code ??
      data?.error_code ??
      data?.details?.code ??
      null
    );
  } catch (error) {
    if (error?.name === "AbortError") {
      throw makeError(
        "Provider request timed out before a response was received."
      );
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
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

// Retrieve all available catalogue pages.
async function getLeagueCatalogue(
  bookmaker,
  sport,
  apiKey,
  deadline
) {
  const all = [];
  let offset = 0;
  let snapshot = null;
  let warning = null;
  let metadata = {};
  let pagesRetrieved = 0;
  let completed = false;

  for (let page = 0; page < MAX_CATALOGUE_PAGES; page++) {
    if (remainingTime(deadline) < 350) {
      warning = "Time budget reached while retrieving league catalogue.";
      break;
    }

    const params = new URLSearchParams({
      bookmaker,
      sport,
      limit: String(CATALOGUE_LIMIT),
      offset: String(offset)
    });

    if (snapshot) params.set("snapshot", snapshot);

    let data;

    try {
      data = await requestJson(
        `/leagues?${params.toString()}`,
        apiKey,
        {},
        deadline
      );
    } catch (error) {
      warning =
        `League catalogue error for ${bookmaker}/${sport}: ${error.message}`;
      break;
    }

    if (!Array.isArray(data.leagues)) {
      warning =
        `Unexpected league catalogue response for ${bookmaker}/${sport}.`;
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
      completed = true;
      break;
    }

    const nextOffset = Number(data.next_offset);
    const nextSnapshot = data.snapshot ?? snapshot;

    if (
      data.next_offset === null ||
      data.next_offset === undefined ||
      !Number.isFinite(nextOffset) ||
      nextOffset <= offset
    ) {
      warning =
        "Catalogue pagination stopped because the provider returned an invalid next_offset.";
      break;
    }

    if (!nextSnapshot) {
      warning =
        "Catalogue pagination stopped because the provider did not return a snapshot.";
      break;
    }

    offset = nextOffset;
    snapshot = nextSnapshot;
  }

  if (
    pagesRetrieved === MAX_CATALOGUE_PAGES &&
    !completed &&
    !warning
  ) {
    warning = "Maximum league catalogue page limit reached.";
  }

  return {
    leagues: all,
    warning,
    metadata,
    pages_retrieved: pagesRetrieved,
    completed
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
    .filter(item => item.score >= 0.90)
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

function extractEvents(result) {
  if (Array.isArray(result?.events)) return result.events;
  if (Array.isArray(result?.fixtures)) return result.fixtures;
  return [];
}

function isExpiredPage(error) {
  return (
    error?.status === 409 ||
    error?.code === "page_expired" ||
    /page_expired/i.test(error?.message || "")
  );
}

function createLeagueState(league) {
  return {
    league,
    offset: 0,
    snapshot: null,
    pages: 0,
    events: [],
    warnings: [],
    done: false,
    completed: false,
    failed: false,
    restartCount: 0
  };
}

function makeLeagueQuery(state) {
  const query = {
    league: state.league.league_id,
    from: state.date,
    to: state.date,
    limit: EVENT_LIMIT,
    offset: state.offset
  };

  if (state.snapshot) {
    query.snapshot = state.snapshot;
  }

  return query;
}

// Search league queries in batches.
// Each league keeps its own offset, snapshot, events and pagination state.
async function searchLeagueBatches(
  bookmaker,
  sport,
  date,
  apiKey,
  leagues,
  catalogue,
  deadline
) {
  const states = leagues.map(league => {
    const state = createLeagueState(league);
    state.date = date;
    return state;
  });

  let batchesCompleted = 0;
  let pagesRetrieved = 0;
  let queriesSubmitted = 0;
  let budgetReached = false;

  while (true) {
    const pending = states.filter(state =>
      !state.done && !state.failed
    );

    if (!pending.length) break;

    if (remainingTime(deadline) < 500) {
      budgetReached = true;
      break;
    }

    const batch = pending.slice(0, QUERY_BATCH_SIZE);

    const queries = batch.map(makeLeagueQuery);

    let payload;

    try {
      queriesSubmitted += queries.length;

      payload = await requestJson(
        "/events/search",
        apiKey,
        {
          method: "POST",
          body: {
            bookmaker,
            sport,
            queries,
            include_markets: false,
            include_unbookable: false,
            detail: "compact"
          }
        },
        deadline
      );
    } catch (error) {
      if (
        isExpiredPage(error) &&
        batch.some(state => state.pages > 0) &&
        batch.every(state => state.restartCount < 1)
      ) {
        for (const state of batch) {
          state.offset = 0;
          state.snapshot = null;
          state.pages = 0;
          state.events = [];
          state.restartCount++;
        }

        continue;
      }

      for (const state of batch) {
        state.failed = true;
        state.warnings.push(error.message);
      }

      if (/time budget|timed out/i.test(error.message)) {
        budgetReached = true;
        break;
      }

      continue;
    }

    if (!Array.isArray(payload.results)) {
      for (const state of batch) {
        state.failed = true;
        state.warnings.push(
          "Provider returned no results array for the league batch."
        );
      }

      continue;
    }

    batchesCompleted++;

    // The API returns one result entry for each submitted query,
    // in the same order as the submitted queries.
    for (let i = 0; i < batch.length; i++) {
      const state = batch[i];
      const result = payload.results[i];

      if (!result) {
        state.failed = true;
        state.warnings.push(
          "Provider omitted this league's result from the batch response."
        );
        continue;
      }

      const events = extractEvents(result);

      for (const event of events) {
        const normalized = normalizeEvent(
          event,
          bookmaker,
          sport,
          catalogue,
          state.league
        );

        if (normalized.home && normalized.away) {
          state.events.push(normalized);
        }
      }

      state.pages++;
      pagesRetrieved++;

      const hasMore = result.has_more ?? false;

      if (!hasMore) {
        state.done = true;
        state.completed = true;
        continue;
      }

      const nextOffset = Number(result.next_offset);
      const nextSnapshot =
        result.snapshot ??
        payload.snapshot ??
        state.snapshot;

      if (
        result.next_offset === null ||
        result.next_offset === undefined ||
        !Number.isFinite(nextOffset) ||
        nextOffset <= state.offset ||
        !nextSnapshot
      ) {
        state.failed = true;
        state.warnings.push(
          "Provider reported more fixtures but did not return valid pagination information."
        );
        continue;
      }

      if (state.pages >= MAX_EVENT_PAGES) {
        state.failed = true;
        state.warnings.push(
          "Maximum event-page safety limit reached for this league."
        );
        continue;
      }

      state.offset = nextOffset;
      state.snapshot = nextSnapshot;
    }
  }

  if (budgetReached) {
    for (const state of states) {
      if (!state.done && !state.failed) {
        state.warnings.push(
          "Search was stopped at the Netlify execution safety limit. This league may have more pages."
        );
      }
    }
  }

  const events = states.flatMap(state => state.events);

  const completed = states.filter(
    state => state.completed
  ).length;

  const failed = states.filter(
    state => state.failed
  ).length;

  const incomplete = states.filter(
    state => !state.completed && !state.failed
  ).length;

  return {
    events,
    states,
    leagues_searched: states.length,
    league_searches_completed: completed,
    league_searches_failed: failed,
    league_searches_incomplete: incomplete,
    batches_completed: batchesCompleted,
    queries_submitted: queriesSubmitted,
    pages_retrieved: pagesRetrieved,
    budget_reached: budgetReached
  };
}

async function searchOne(
  bookmakerKey,
  sportKey,
  date,
  apiKey,
  deadline
) {
  const bookmaker = BOOKMAKERS[bookmakerKey];
  const sport = SPORTS[sportKey];

  const catalogueResult = await getLeagueCatalogue(
    bookmaker,
    sport,
    apiKey,
    deadline
  );

  const catalogue = catalogueResult.leagues;

  const usableLeagues = catalogue.filter(league =>
    league.league_id !== null &&
    league.league_id !== undefined &&
    String(league.league_id).trim() !== ""
  );

  const warnings = [];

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

  let searchResult = {
    events: [],
    states: [],
    leagues_searched: 0,
    league_searches_completed: 0,
    league_searches_failed: 0,
    league_searches_incomplete: 0,
    batches_completed: 0,
    queries_submitted: 0,
    pages_retrieved: 0,
    budget_reached: false
  };

  if (usableLeagues.length && remainingTime(deadline) > 500) {
    searchResult = await searchLeagueBatches(
      bookmaker,
      sport,
      date,
      apiKey,
      usableLeagues,
      catalogue,
      deadline
    );
  } else if (usableLeagues.length) {
    warnings.push(
      "No time remained to begin the league event searches."
    );
  }

  for (const state of searchResult.states) {
    for (const warning of state.warnings) {
      warnings.push(
        `${state.league.name ?? state.league.league_id}: ${warning}`
      );
    }
  }

  if (
    usableLeagues.length > 0 &&
    searchResult.events.length === 0
  ) {
    warnings.push(
      `The provider catalogue supplied ${usableLeagues.length} searchable leagues for ${bookmaker}/${sport}, but no usable fixtures were returned for ${date}.`
    );
  }

  const leagueDetails = searchResult.states.map(state => ({
    league: state.league.name ?? null,
    league_id: state.league.league_id,
    status: state.completed
      ? "completed"
      : state.failed
        ? "failed"
        : "incomplete",
    fixtures: state.events.length,
    pages: state.pages,
    warnings: state.warnings
  }));

  return {
    bookmaker: bookmakerKey,
    sport: sportKey,
    count: searchResult.events.length,
    catalogue_count: catalogue.length,
    catalogue_pages_retrieved: catalogueResult.pages_retrieved,
    catalogue_completed: catalogueResult.completed,
    leagues_searched: searchResult.leagues_searched,
    league_searches_completed: searchResult.league_searches_completed,
    league_searches_failed: searchResult.league_searches_failed,
    league_searches_incomplete: searchResult.league_searches_incomplete,
    batches_completed: searchResult.batches_completed,
    queries_submitted: searchResult.queries_submitted,
    pages_retrieved: searchResult.pages_retrieved,
    budget_reached: searchResult.budget_reached,
    catalogue_metadata: catalogueResult.metadata,
    league_details: leagueDetails,
    warnings,
    events: searchResult.events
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
    item => item.bookmaker === "sportybet_gh"
  );

  const footballcom = fixtures.filter(
    item => item.bookmaker === "footballcom_gh"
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

function uniqueFixtures(fixtures) {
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

  return [...unique.values()];
}

function sumValues(object) {
  return Object.values(object).reduce(
    (sum, value) => sum + Number(value || 0),
    0
  );
}

export const handler = async function(event) {
  const startedAt = Date.now();
  const deadline = startedAt + FUNCTION_BUDGET_MS;

  try {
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
        tasks.push({
          bookmaker,
          sport,
          run: () => searchOne(
            bookmaker,
            sport,
            date,
            apiKey,
            deadline
          )
        });
      }
    }

    const results = [];
    const errors = [];
    const warnings = [];
    const fixtures = [];

    const providerCounts = {};
    const catalogueCounts = {};
    const cataloguePageCounts = {};
    const leagueSearchCounts = {};
    const leagueSearchCompletedCounts = {};
    const leagueSearchFailedCounts = {};
    const leagueSearchIncompleteCounts = {};
    const batchCounts = {};
    const queryCounts = {};
    const pageCounts = {};
    const coverageDetails = {};
    const leagueSearchDetails = {};

    // Run one bookmaker/sport task at a time to protect
    // the Netlify execution budget.
    for (const task of tasks) {
      if (remainingTime(deadline) < 500) {
        errors.push(
          `${task.bookmaker}/${task.sport}: not started because the function execution safety limit was reached.`
        );
        continue;
      }

      try {
        const result = await task.run();

        results.push(result);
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

        leagueSearchIncompleteCounts[key] =
          result.league_searches_incomplete;

        batchCounts[key] = result.batches_completed;
        queryCounts[key] = result.queries_submitted;
        pageCounts[key] = result.pages_retrieved;

        coverageDetails[key] = {
          ...result.catalogue_metadata,
          catalogue_pages_retrieved:
            result.catalogue_pages_retrieved,
          catalogue_completed: result.catalogue_completed,
          leagues_found: result.catalogue_count,
          leagues_searched: result.leagues_searched,
          league_searches_completed:
            result.league_searches_completed,
          league_searches_failed:
            result.league_searches_failed,
          league_searches_incomplete:
            result.league_searches_incomplete,
          batches_completed: result.batches_completed,
          queries_submitted: result.queries_submitted,
          event_pages_retrieved: result.pages_retrieved,
          budget_reached: result.budget_reached
        };

        // Keep the response size controlled.
        leagueSearchDetails[key] =
          result.league_details.slice(0, 100);

        if (result.league_details.length > 100) {
          warnings.push(
            `${key}: only the first 100 league detail records are included in the diagnostic report.`
          );
        }

        warnings.push(...result.warnings);
      } catch (error) {
        errors.push(
          `${task.bookmaker}/${task.sport}: ${error.message}`
        );
      }
    }

    const allFixtures = uniqueFixtures(fixtures);

    const bothSelected =
      bookmakers.includes("sportybet_gh") &&
      bookmakers.includes("footballcom_gh");

    const comparison = bothSelected
      ? compareFixtures(allFixtures)
      : { verified: [], potential: [], review: [] };

    const searchesCompleted = results.length;
    const searchesFailed = tasks.length - searchesCompleted;

    const totalLeagueSearches = sumValues(leagueSearchCounts);
    const totalLeagueSearchesCompleted =
      sumValues(leagueSearchCompletedCounts);
    const totalLeagueSearchesFailed =
      sumValues(leagueSearchFailedCounts);
    const totalLeagueSearchesIncomplete =
      sumValues(leagueSearchIncompleteCounts);
    const totalBatches = sumValues(batchCounts);
    const totalQueries = sumValues(queryCounts);
    const totalPages = sumValues(pageCounts);

    const budgetReached =
      remainingTime(deadline) < 500 ||
      results.some(result => result.budget_reached);

    const visibleErrors = [
      ...errors,
      ...warnings.map(message => `Provider warning: ${message}`)
    ].slice(0, 100);

    return reply(200, {
      ok: true,
      date,

      selected_bookmakers: bookmakers,
      selected_sports: sports,

      comparison_performed: bothSelected,

      searches_requested: tasks.length,
      searches_completed: searchesCompleted,
      searches_failed: searchesFailed,

      total_fixtures: allFixtures.length,

      bookmaker_counts: {
        sportybet_gh: allFixtures.filter(
          item => item.bookmaker === "sportybet_gh"
        ).length,
        footballcom_gh: allFixtures.filter(
          item => item.bookmaker === "footballcom_gh"
        ).length
      },

      provider_counts: providerCounts,
      catalogue_counts: catalogueCounts,
      catalogue_pages_retrieved: cataloguePageCounts,

      league_search_counts: leagueSearchCounts,
      league_searches_completed: leagueSearchCompletedCounts,
      league_searches_failed: leagueSearchFailedCounts,
      league_searches_incomplete: leagueSearchIncompleteCounts,

      batches_completed: batchCounts,
      queries_submitted: queryCounts,
      pages_retrieved: pageCounts,

      diagnostics: {
        total_leagues_searched: totalLeagueSearches,
        total_league_searches_completed:
          totalLeagueSearchesCompleted,
        total_league_searches_failed:
          totalLeagueSearchesFailed,
        total_league_searches_incomplete:
          totalLeagueSearchesIncomplete,
        total_batches_completed: totalBatches,
        total_queries_submitted: totalQueries,
        total_event_pages_retrieved: totalPages,
        execution_time_ms: Date.now() - startedAt,
        execution_budget_reached: budgetReached,
        partial_results:
          budgetReached ||
          searchesFailed > 0 ||
          totalLeagueSearchesFailed > 0 ||
          totalLeagueSearchesIncomplete > 0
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
      warnings: warnings.slice(0, 100)
    });
  } catch (error) {
    return reply(500, {
      ok: false,
      error: "The fixture scanner encountered an unexpected server error.",
      details: String(error?.message || "Unknown server error")
    });
  }
};
