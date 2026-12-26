
export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };

  const send = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers
    });

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers
    });
  }

  if (request.method !== "GET") {
    return send({
      success: false,
      error: "Only GET requests are supported."
    }, 405);
  }

  const sports = {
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

  const bookmakers = {
    sportybet_gh: "sportybet_gh",
    footballcom_gh: "football.com_gh"
  };

  const MAX_PAGES = 10;
  const PAGE_LIMIT = 200;

  function validDate(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) {
      return false;
    }

    const parsed = new Date(`${date}T00:00:00.000Z`);

    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === date
    );
  }

  function extractEvents(data) {
    const events = [];

    if (Array.isArray(data?.results)) {
      for (const result of data.results) {
        if (Array.isArray(result?.events)) {
          events.push(...result.events);
        }
      }
    }

    if (Array.isArray(data?.events)) {
      events.push(...data.events);
    }

    if (Array.isArray(data?.result?.events)) {
      events.push(...data.result.events);
    }

    return events;
  }

  function getPagination(data) {
    const result = Array.isArray(data?.results)
      ? data.results[0]
      : {};

    return {
      hasMore: Boolean(
        result?.has_more ??
        data?.has_more ??
        false
      ),

      nextOffset:
        result?.next_offset ??
        data?.next_offset ??
        null,

      snapshot:
        data?.snapshot ??
        result?.snapshot ??
        null
    };
  }

  function normalizeEvent(event, sport, bookmaker) {
    if (!event || typeof event !== "object") {
      return null;
    }

    const home =
      event.home ||
      event.home_team ||
      event.homeTeam ||
      "";

    const away =
      event.away ||
      event.away_team ||
      event.awayTeam ||
      "";

    const kickoff =
      event.kickoff ||
      event.commence_time ||
      event.start_time ||
      event.startTime ||
      "";

    if (!home || !away || !kickoff) {
      return null;
    }

    const league =
      event.league ||
      event.competition_name ||
      event.tournament ||
      "";

    const leagueName =
      typeof league === "string"
        ? league
        : league?.name || "";

    const country =
      event.country ||
      event.competition?.country ||
      "";

    const eventId = String(
      event.event_id ||
      event.id ||
      event.fixture_id ||
      ""
    );

    const normalized = {
      id: eventId,
      event_id: eventId,

      sport_key: sport,

      commence_time: kickoff,

      home_team: String(home),
      away_team: String(away),

      competition: {
        name: String(leagueName),
        country: String(country)
      },

      competition_name: String(leagueName),
      country: String(country),

      bookmakers: [{
        key: bookmaker
      }]
    };

    const leagueId =
      event.league_id ||
      event.competition_id ||
      event.tournament_id ||
      (
        typeof event.league === "object"
          ? event.league?.id
          : ""
      );

    if (leagueId) {
      normalized.competition_key = String(leagueId);
    }

    // Preserve provider information for accurate review.
    if (typeof event.bookable === "boolean") {
      normalized.bookable = event.bookable;
    }

    if (typeof event.live === "boolean") {
      normalized.live = event.live;
    }

    if (event.score !== undefined) {
      normalized.score = event.score;
    }

    if (event.confidence) {
      normalized.provider_confidence = event.confidence;
    }

    return normalized;
  }

  async function searchBookmaker(
    frontendKey,
    apiBookmaker,
    providerSport,
    sportInput,
    date,
    apiKey
  ) {
    const collected = [];
    const errors = [];
    const seen = new Set();

    let offset = 0;
    let snapshot = null;
    let pages = 0;
    let hasMore = false;
    let stoppedBecauseOfPageLimit = false;

    while (pages < MAX_PAGES) {
      const body = {
        bookmaker: apiBookmaker,
        sport: providerSport,

        queries: [{
          state: "all",
          from: date,
          to: date,
          limit: PAGE_LIMIT
        }],

        // Include events that are no longer bookable.
        include_unbookable: true,

        // Keep the response lighter.
        detail: "compact"
      };

      // Continue from the same index snapshot.
      if (snapshot !== null && snapshot !== undefined) {
        body.snapshot = snapshot;
        body.offset = offset;
      }

      let response;
      let data;

      try {
        response = await fetch(
          "https://api.managebetcodes.app/v1/events/search",
          {
            method: "POST",

            headers: {
              "Content-Type": "application/json",
              "X-API-Key": apiKey,
              "Accept": "application/json"
            },

            body: JSON.stringify(body)
          }
        );

        data = await response.json().catch(() => ({}));

      } catch (error) {
        errors.push({
          bookmaker: frontendKey,
          message: error.message || "Network request failed."
        });

        break;
      }

      pages++;

      if (!response.ok) {
        errors.push({
          bookmaker: frontendKey,
          status: response.status,
          error: data
        });

        // A changed snapshot requires restarting pagination.
        if (
          response.status === 409 &&
          pages < MAX_PAGES
        ) {
          offset = 0;
          snapshot = null;
          continue;
        }

        break;
      }

      if (
        snapshot === null &&
        data?.snapshot
      ) {
        snapshot = data.snapshot;
      }

      const providerEvents = extractEvents(data);

      for (const event of providerEvents) {
        const normalized = normalizeEvent(
          event,
          sportInput,
          frontendKey
        );

        if (!normalized) {
          continue;
        }

        const identity = normalized.event_id
          ? `${frontendKey}:${normalized.event_id}`
          : [
              frontendKey,
              normalized.commence_time,
              normalized.home_team.toLowerCase(),
              normalized.away_team.toLowerCase(),
              normalized.competition_name.toLowerCase()
            ].join("|");

        if (seen.has(identity)) {
          continue;
        }

        seen.add(identity);
        collected.push(normalized);
      }

      const pagination = getPagination(data);

      hasMore = pagination.hasMore;

      if (!hasMore) {
        break;
      }

      if (
        pagination.snapshot &&
        snapshot === null
      ) {
        snapshot = pagination.snapshot;
      }

      if (pagination.nextOffset === null) {
        errors.push({
          bookmaker: frontendKey,
          message:
            "More results were reported, but no next offset was supplied."
        });

        break;
      }

      if (snapshot === null) {
        errors.push({
          bookmaker: frontendKey,
          message:
            "Pagination cannot safely continue because the provider did not supply a snapshot."
        });

        break;
      }

      offset = Number(pagination.nextOffset);

      if (!Number.isFinite(offset) || offset < 0) {
        errors.push({
          bookmaker: frontendKey,
          message: "The provider returned an invalid pagination offset."
        });

        break;
      }

      if (pages >= MAX_PAGES) {
        stoppedBecauseOfPageLimit = true;
        break;
      }
    }

    return {
      bookmaker: frontendKey,
      success: pages > 0 && errors.length === 0,
      partial: collected.length > 0 && errors.length > 0,
      count: collected.length,
      pages,
      has_more: hasMore,
      page_limit_reached: stoppedBecauseOfPageLimit,
      events: collected,
      errors
    };
  }

  try {
    const url = new URL(request.url);

    const date = url.searchParams.get("date");

    const bookmakerChoice =
      url.searchParams.get("bookmaker") || "both";

    const sportInput =
      url.searchParams.get("sport") || "soccer";

    if (!validDate(date)) {
      return send({
        success: false,
        error: "A valid date is required in YYYY-MM-DD format."
      }, 400);
    }

    if (!sports[sportInput]) {
      return send({
        success: false,
        error: "Unsupported sport.",
        supported_sports: Object.keys(sports)
      }, 400);
    }

    let selectedBookmakers;

    if (bookmakerChoice === "both") {
      selectedBookmakers = [
        ["sportybet_gh", bookmakers.sportybet_gh],
        ["footballcom_gh", bookmakers.footballcom_gh]
      ];
    } else if (bookmakers[bookmakerChoice]) {
      selectedBookmakers = [
        [bookmakerChoice, bookmakers[bookmakerChoice]]
      ];
    } else {
      return send({
        success: false,
        error: "Unsupported bookmaker selection.",
        supported_bookmakers: [
          "sportybet_gh",
          "footballcom_gh",
          "both"
        ]
      }, 400);
    }

    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return send({
        success: false,
        error: "MBC_API_KEY is not configured in Netlify."
      }, 500);
    }

    const providerSport = sports[sportInput];

    const results = await Promise.all(
      selectedBookmakers.map(
        ([frontendKey, apiBookmaker]) =>
          searchBookmaker(
            frontendKey,
            apiBookmaker,
            providerSport,
            sportInput,
            date,
            apiKey
          )
      )
    );

    const events = results.flatMap(
      result => result.events || []
    );

    const errors = results.flatMap(
      result => result.errors || []
    );

    const successfulBookmakers = results
      .filter(result => result.success)
      .map(result => ({
        bookmaker: result.bookmaker,
        count: result.count,
        pages: result.pages
      }));

    const failedBookmakers = results
      .filter(result => !result.success)
      .map(result => result.bookmaker);

    const partialResults = results.some(
      result =>
        result.partial ||
        result.page_limit_reached ||
        result.has_more
    );

    if (successfulBookmakers.length === 0 && events.length === 0) {
      return send({
        success: false,
        date,
        sport: sportInput,
        bookmaker_requested: bookmakerChoice,
        response: [],
        count: 0,
        errors,
        message:
          "The provider did not return usable fixtures. This does not prove that no historical matches existed."
      }, 502);
    }

    return send({
      success: true,

      date,
      sport: sportInput,
      provider_sport: providerSport,

      bookmaker_requested: bookmakerChoice,

      successful_bookmakers: successfulBookmakers,
      failed_bookmakers: failedBookmakers,

      response: events,
      count: events.length,

      errors,

      pagination: {
        maximum_pages_per_bookmaker: MAX_PAGES,
        page_limit: PAGE_LIMIT,
        incomplete: partialResults
      },

      historical_search: {
        requested: true,
        includes_unbookable: true,
        provider_archive_guaranteed: false,
        note:
          "Past dates are requested, including unbookable events. Availability depends on the historical data retained and exposed by the provider."
      }

    });

  } catch (error) {
    return send({
      success: false,
      error: "Unable to retrieve fixtures.",
      details: error.message || "Unknown server error."
    }, 500);
  }
};
