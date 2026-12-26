
const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const SPORTS = {
  soccer: "football",
  football: "football",
  basketball: "basketball",
  american_football: "american_football",
  baseball: "baseball",
  cricket: "cricket",
  ice_hockey: "ice_hockey",
  rugby_league: "rugby_league",
  rugby_union: "rugby_union",
  tennis: "tennis"
};

const BOOKMAKERS = {
  sportybet_gh: "sportybet_gh",
  footballcom_gh: "football.com_gh"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS
  });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;

  const parsed = new Date(`${value}T00:00:00Z`);

  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

async function readResponse(response) {
  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status}: ${text.slice(0, 600)}`
    );
  }

  if (!text) return {};

  if ((response.headers.get("content-type") || "")
    .includes("text/event-stream")) {
    const lines = text
      .split(/\r?\n/)
      .filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trim())
      .filter(Boolean);

    for (const line of lines.reverse()) {
      try {
        return JSON.parse(line);
      } catch (_) {}
    }

    throw new Error("Could not read the MCP event-stream response.");
  }

  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error("The provider returned invalid JSON.");
  }
}

async function searchLocalDatabase(apiKey, date, sport) {
  const response = await fetch(
    "https://api.managebetcodes.app/v1/mcp",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "X-API-Key": apiKey
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "mbc_search_fixtures",
          arguments: {
            date,
            sport,
            limit: 25
          }
        }
      })
    }
  );

  const result = await readResponse(response);

  if (result.error) {
    throw new Error(
      result.error.message || "Local fixture search failed."
    );
  }

  if (result.result?.isError) {
    throw new Error("The local fixture tool reported an error.");
  }

  return result.result || result;
}

function extractToolData(result) {
  if (result.structuredContent) {
    return result.structuredContent;
  }

  const blocks = Array.isArray(result.content)
    ? result.content
    : [];

  for (const block of blocks) {
    if (typeof block.text !== "string") continue;

    try {
      return JSON.parse(block.text);
    } catch (_) {
      const first = block.text.indexOf("{");
      const last = block.text.lastIndexOf("}");

      if (first >= 0 && last > first) {
        try {
          return JSON.parse(block.text.slice(first, last + 1));
        } catch (_) {}
      }
    }
  }

  return result;
}

function findFixtures(value, depth = 0) {
  if (!value || depth > 5) return [];

  if (Array.isArray(value)) {
    if (value.some(item =>
      item && typeof item === "object" &&
      (
        item.home || item.home_team || item.homeTeam ||
        item.away || item.away_team || item.awayTeam
      )
    )) {
      return value;
    }

    for (const item of value) {
      const found = findFixtures(item, depth + 1);
      if (found.length) return found;
    }

    return [];
  }

  if (typeof value !== "object") return [];

  for (const key of [
    "fixtures", "events", "matches",
    "results", "data", "items"
  ]) {
    if (value[key] !== undefined) {
      const found = findFixtures(value[key], depth + 1);
      if (found.length) return found;
    }
  }

  for (const nested of Object.values(value)) {
    if (nested && typeof nested === "object") {
      const found = findFixtures(nested, depth + 1);
      if (found.length) return found;
    }
  }

  return [];
}

function firstValue(...values) {
  return values.find(value =>
    value !== undefined &&
    value !== null &&
    String(value).trim() !== ""
  ) || "";
}

function normalizeLocalFixture(fixture, sport, date, index) {
  const home = firstValue(
    fixture.home,
    fixture.home_team,
    fixture.homeTeam,
    fixture.teams?.home?.name,
    fixture.participants?.[0]?.name
  );

  const away = firstValue(
    fixture.away,
    fixture.away_team,
    fixture.awayTeam,
    fixture.teams?.away?.name,
    fixture.participants?.[1]?.name
  );

  const kickoff = firstValue(
    fixture.kickoff,
    fixture.commence_time,
    fixture.start_time,
    fixture.startTime,
    fixture.fixture?.date,
    fixture.date_time,
    fixture.datetime
  );

  if (!home || !away || !kickoff) return null;

  const timestamp = Date.parse(kickoff);
  if (!Number.isFinite(timestamp)) return null;

  if (new Date(timestamp).toISOString().slice(0, 10) !== date) {
    return null;
  }

  const leagueValue = firstValue(
    fixture.league,
    fixture.competition?.name,
    fixture.competition_name,
    fixture.league_name,
    fixture.tournament?.name
  );

  const league = typeof leagueValue === "object"
    ? firstValue(leagueValue.name, leagueValue.title)
    : leagueValue;

  const countryValue = firstValue(
    fixture.country,
    fixture.competition?.country,
    fixture.tournament?.country
  );

  const country = typeof countryValue === "object"
    ? firstValue(countryValue.name, countryValue.code)
    : countryValue;

  return {
    id: String(firstValue(
      fixture.event_id,
      fixture.id,
      fixture.fixture_id,
      `local-${sport}-${date}-${index}`
    )),
    sport_key: sport,
    commence_time: new Date(timestamp).toISOString(),
    home_team: String(home),
    away_team: String(away),
    competition_name: String(league || ""),
    country: String(country || ""),
    source: "managebetcodes_local_database",
    source_name: "Manage Bet Codes local fixture database"
  };
}

async function getHistoricalFixtures(apiKey, date, sport) {
  try {
    const toolResult = await searchLocalDatabase(
      apiKey,
      date,
      sport
    );

    const parsed = extractToolData(toolResult);
    const rawFixtures = findFixtures(parsed);

    const fixtures = rawFixtures
      .map((fixture, index) =>
        normalizeLocalFixture(fixture, sport, date, index)
      )
      .filter(Boolean);

    return {
      success: true,
      fixtures,
      count: fixtures.length,
      error: null
    };
  } catch (error) {
    return {
      success: false,
      fixtures: [],
      count: 0,
      error: error.message
    };
  }
}

async function searchBookmaker(apiKey, date, sport, bookmaker) {
  const response = await fetch(
    "https://api.managebetcodes.app/v1/events/search",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
        "Accept": "application/json"
      },
      body: JSON.stringify({
        bookmaker,
        sport,
        queries: [{
          state: "all",
          from: date,
          to: date,
          limit: 200
        }]
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    return {
      success: false,
      events: [],
      status: response.status,
      error: data
    };
  }

  const providerEvents = Array.isArray(data.results)
    ? data.results.flatMap(result =>
        Array.isArray(result.events) ? result.events : []
      )
    : [];

  const events = providerEvents
    .filter(event =>
      event && event.home && event.away && event.kickoff
    )
    .map(event => {
      const normalized = {
        id: String(event.event_id || ""),
        event_id: String(event.event_id || ""),
        sport_key: sport,
        commence_time: event.kickoff,
        home_team: event.home,
        away_team: event.away,
        competition: {
          name: event.league || "",
          country: event.country || ""
        },
        competition_name: event.league || "",
        country: event.country || "",
        bookmakers: [{ key: bookmaker }]
      };

      if (event.league_id) {
        normalized.competition_key = String(event.league_id);
      }

      return normalized;
    });

  return { success: true, events };
}

export default async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: HEADERS
    });
  }

  if (request.method !== "GET") {
    return json({
      success: false,
      error: "Only GET requests are supported."
    }, 405);
  }

  try {
    const url = new URL(request.url);

    const date = url.searchParams.get("date");
    const bookmakerChoice =
      url.searchParams.get("bookmaker") || "both";
    const sportInput =
      url.searchParams.get("sport") || "soccer";

    if (!validDate(date)) {
      return json({
        success: false,
        error: "A valid calendar date is required."
      }, 400);
    }

    if (!SPORTS[sportInput]) {
      return json({
        success: false,
        error: "Unsupported sport."
      }, 400);
    }

    let selectedBookmakers;

    if (bookmakerChoice === "both") {
      selectedBookmakers = [
        ["sportybet_gh", BOOKMAKERS.sportybet_gh],
        ["footballcom_gh", BOOKMAKERS.footballcom_gh]
      ];
    } else if (BOOKMAKERS[bookmakerChoice]) {
      selectedBookmakers = [
        [bookmakerChoice, BOOKMAKERS[bookmakerChoice]]
      ];
    } else {
      return json({
        success: false,
        error: "Unsupported bookmaker selection."
      }, 400);
    }

    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return json({
        success: false,
        error: "MBC_API_KEY is not configured in Netlify."
      }, 500);
    }

    const providerSport = SPORTS[sportInput];

    const bookmakerResults = await Promise.all(
      selectedBookmakers.map(async ([frontendKey, apiBookmaker]) => ({
        bookmaker: frontendKey,
        ...await searchBookmaker(
          apiKey,
          date,
          providerSport,
          apiBookmaker
        )
      }))
    );

    // Separate local database search. Never mix into bookmaker results.
    const localResult = await getHistoricalFixtures(
      apiKey,
      date,
      providerSport
    );

    const bookmakerEvents = bookmakerResults.flatMap(
      result => result.events || []
    );

    const errors = bookmakerResults
      .filter(result => !result.success)
      .map(result => ({
        bookmaker: result.bookmaker,
        status: result.status,
        error: result.error
      }));

    const allBookmakersFailed =
      bookmakerResults.every(result => !result.success);

    return json({
      success: !allBookmakersFailed,
      date,
      sport: sportInput,
      provider_sport: providerSport,
      bookmaker_requested: bookmakerChoice,

      response: bookmakerEvents,
      count: bookmakerEvents.length,
      errors,

      historical_fixtures: localResult.fixtures,
      historical_count: localResult.count,
      historical_success: localResult.success,
      historical_error: localResult.error,

      historical_source:
        "Manage Bet Codes local fixture database",
      historical_is_bookmaker_listing: false
    });

  } catch (error) {
    return json({
      success: false,
      error: "Unable to retrieve fixtures.",
      details: error.message
    }, 500);
  }
};
