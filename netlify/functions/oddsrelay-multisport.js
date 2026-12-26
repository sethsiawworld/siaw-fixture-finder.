
import { getStore } from "@netlify/blobs";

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

const ARCHIVE_STORE_NAME = "siaw-fixture-finder-archive";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS
  });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00Z`);

  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function firstValue(...values) {
  return values.find(value =>
    value !== undefined &&
    value !== null &&
    String(value).trim() !== ""
  ) || "";
}

function archiveRecord(event, date, sport, bookmaker) {
  const kickoff = firstValue(event.kickoff, event.commence_time);
  const home = firstValue(event.home, event.home_team);
  const away = firstValue(event.away, event.away_team);

  if (
    !kickoff ||
    !home ||
    !away ||
    !Number.isFinite(Date.parse(kickoff))
  ) {
    return null;
  }

  const eventId = String(firstValue(event.event_id, event.id));

  const stableIdentity = eventId || [
    kickoff,
    home,
    away,
    firstValue(event.league, event.competition_name)
  ].join("|");

  const competition = firstValue(
    event.league,
    event.competition_name,
    event.competition?.name
  );

  const country = firstValue(
    event.country,
    event.competition?.country
  );

  return {
    key: `fixtures/${date}/${sport}/${bookmaker}/${encodeURIComponent(stableIdentity)}`,
    value: {
      id: eventId || stableIdentity,
      event_id: eventId || stableIdentity,
      sport_key: sport,
      commence_time: new Date(Date.parse(kickoff)).toISOString(),
      home_team: String(home),
      away_team: String(away),
      competition_name: String(competition),
      country: String(country),
      bookmaker_key: bookmaker,
      archive_date: date,
      source: "siaw_fixture_finder_archive",
      source_name: "SIAW Fixture Finder historical archive"
    }
  };
}

async function saveFixturesToArchive(
  store,
  date,
  sport,
  bookmaker,
  events
) {
  const records = events
    .map(event => archiveRecord(event, date, sport, bookmaker))
    .filter(Boolean);

  let newlySaved = 0;

  for (const record of records) {
    let existed = false;

    try {
      const previous = await store.get(record.key, {
        type: "json",
        consistency: "strong"
      });

      existed = previous !== null;
    } catch (_) {
      existed = false;
    }

    await store.setJSON(record.key, record.value);

    if (!existed) {
      newlySaved++;
    }
  }

  return newlySaved;
}

async function readArchive(
  store,
  date,
  sport,
  selectedBookmakers
) {
  const prefix = `fixtures/${date}/${sport}/`;

  const { blobs = [] } = await store.list({ prefix });

  const allowedBookmakers = new Set(selectedBookmakers);

  const records = await Promise.all(
    blobs.map(async blob => {
      try {
        return await store.get(blob.key, {
          type: "json",
          consistency: "strong"
        });
      } catch (_) {
        return null;
      }
    })
  );

  return records
    .filter(record =>
      record &&
      record.archive_date === date &&
      record.sport_key === sport &&
      allowedBookmakers.has(record.bookmaker_key)
    )
    .sort((a, b) =>
      Date.parse(a.commence_time) - Date.parse(b.commence_time)
    );
}

async function searchBookmaker(
  apiKey,
  date,
  providerSport,
  apiBookmaker,
  frontendBookmaker,
  frontendSport
) {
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
        bookmaker: apiBookmaker,
        sport: providerSport,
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
      event &&
      event.home &&
      event.away &&
      event.kickoff
    )
    .map(event => {
      const normalized = {
        id: String(event.event_id || ""),
        event_id: String(event.event_id || ""),
        sport_key: frontendSport,
        commence_time: event.kickoff,
        home_team: event.home,
        away_team: event.away,
        competition: {
          name: event.league || "",
          country: event.country || ""
        },
        competition_name: event.league || "",
        country: event.country || "",
        bookmakers: [{
          key: frontendBookmaker
        }]
      };

      if (event.league_id) {
        normalized.competition_key = String(event.league_id);
      }

      return normalized;
    });

  return {
    success: true,
    events,
    provider_count: providerEvents.length,
    normalized_count: events.length
  };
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

    // New frontend sends a comma-separated list:
    // sports=soccer,basketball,tennis
    // The old single-sport parameter remains supported.
    const sportsInput =
      url.searchParams.get("sports") ||
      url.searchParams.get("sport") ||
      "soccer";

    if (!validDate(date)) {
      return json({
        success: false,
        error: "A valid calendar date is required."
      }, 400);
    }

    const requestedSports = [
      ...new Set(
        sportsInput.split(",")
          .map(value => value.trim().toLowerCase())
          .filter(Boolean)
          .map(value => value === "football" ? "soccer" : value)
      )
    ];

    if (
      !requestedSports.length ||
      requestedSports.some(sport => !SPORTS[sport])
    ) {
      return json({
        success: false,
        error: "One or more selected sports are unsupported.",
        requested_sports: requestedSports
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

    const archiveStore = getStore({
      name: ARCHIVE_STORE_NAME,
      consistency: "strong"
    });

    // Search every selected sport and bookmaker combination.
    const searchJobs = [];

    for (const frontendSport of requestedSports) {
      const providerSport = SPORTS[frontendSport];

      for (const [frontendKey, apiBookmaker] of selectedBookmakers) {
        searchJobs.push({
          frontendSport,
          providerSport,
          frontendKey,
          apiBookmaker
        });
      }
    }

    const bookmakerResults = await Promise.all(
      searchJobs.map(async job => {
        const result = await searchBookmaker(
          apiKey,
          date,
          job.providerSport,
          job.apiBookmaker,
          job.frontendKey,
          job.frontendSport
        );

        return {
          sport: job.frontendSport,
          provider_sport: job.providerSport,
          bookmaker: job.frontendKey,
          ...result
        };
      })
    );

    let archivedNow = 0;
    const archiveSaveErrors = [];

    for (const result of bookmakerResults) {
      if (!result.success || !result.events?.length) {
        continue;
      }

      try {
        archivedNow += await saveFixturesToArchive(
          archiveStore,
          date,
          result.provider_sport,
          result.bookmaker,
          result.events
        );
      } catch (error) {
        archiveSaveErrors.push({
          sport: result.sport,
          bookmaker: result.bookmaker,
          error: error.message
        });
      }
    }

    let historicalFixtures = [];
    let archiveReadSuccess = true;
    let archiveReadError = null;

    try {
      const archiveGroups = await Promise.all(
        requestedSports.map(async frontendSport => {
          const providerSport = SPORTS[frontendSport];

          return readArchive(
            archiveStore,
            date,
            providerSport,
            selectedBookmakers.map(item => item[0])
          );
        })
      );

      historicalFixtures = archiveGroups.flat();
    } catch (error) {
      archiveReadSuccess = false;
      archiveReadError = error.message;
    }

    const bookmakerEvents = bookmakerResults.flatMap(
      result => result.events || []
    );

    const errors = bookmakerResults
      .filter(result => !result.success)
      .map(result => ({
        sport: result.sport,
        bookmaker: result.bookmaker,
        status: result.status,
        error: result.error
      }));

    const successfulSearches = bookmakerResults.filter(
      result => result.success
    ).length;

    return json({
      success: successfulSearches > 0,

      date,
      sports_requested: requestedSports,
      bookmaker_requested: bookmakerChoice,

      searches_completed: successfulSearches,
      searches_requested: bookmakerResults.length,

      response: bookmakerEvents,
      count: bookmakerEvents.length,

      provider_counts: bookmakerResults.map(result => ({
        sport: result.sport,
        bookmaker: result.bookmaker,
        success: result.success,
        provider_count: result.provider_count || 0,
        normalized_count: result.normalized_count || 0
      })),

      errors,

      historical_fixtures: historicalFixtures,
      historical_count: historicalFixtures.length,
      historical_success: archiveReadSuccess,
      historical_error: archiveReadError,

      historical_source:
        "SIAW Fixture Finder persistent archive",

      historical_is_bookmaker_listing: false,

      archive_saved_now: archivedNow,
      archive_save_errors: archiveSaveErrors
    });

  } catch (error) {
    return json({
      success: false,
      error: "Unable to retrieve fixtures.",
      details: error.message
    }, 500);
  }
};
