
export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  try {
    const url = new URL(request.url);

    const date = url.searchParams.get("date");
    const bookmakerChoice =
      url.searchParams.get("bookmaker") || "both";

    const sportInput =
      url.searchParams.get("sport") || "soccer";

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

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return new Response(JSON.stringify({
        success: false,
        error: "A valid date is required."
      }), { status: 400, headers });
    }

    if (!sports[sportInput]) {
      return new Response(JSON.stringify({
        success: false,
        error: "Unsupported sport."
      }), { status: 400, headers });
    }

    const bookmakerMap = {
      sportybet_gh: "sportybet_gh",
      footballcom_gh: "football.com_gh"
    };

    let selectedBookmakers;

    if (bookmakerChoice === "both") {
      selectedBookmakers = [
        ["sportybet_gh", "sportybet_gh"],
        ["footballcom_gh", "football.com_gh"]
      ];
    } else if (bookmakerMap[bookmakerChoice]) {
      selectedBookmakers = [
        [bookmakerChoice, bookmakerMap[bookmakerChoice]]
      ];
    } else {
      return new Response(JSON.stringify({
        success: false,
        error: "Unsupported bookmaker selection."
      }), { status: 400, headers });
    }

    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return new Response(JSON.stringify({
        success: false,
        error: "MBC_API_KEY is not configured."
      }), { status: 500, headers });
    }

    const providerSport = sports[sportInput];

    const results = await Promise.all(
      selectedBookmakers.map(async ([frontendKey, apiBookmaker]) => {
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
            bookmaker: frontendKey,
            success: false,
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
              sport_key: sportInput,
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
                key: frontendKey
              }]
            };

            if (event.league_id) {
              normalized.competition_key =
                String(event.league_id);
            }

            return normalized;
          });

        return {
          bookmaker: frontendKey,
          success: true,
          events
        };
      })
    );

    const events = results.flatMap(
      result => result.events || []
    );

    const errors = results
      .filter(result => !result.success)
      .map(result => ({
        bookmaker: result.bookmaker,
        status: result.status,
        error: result.error
      }));

    if (results.every(result => !result.success)) {
      return new Response(JSON.stringify({
        success: false,
        date,
        sport: sportInput,
        bookmaker_requested: bookmakerChoice,
        response: [],
        errors
      }), { status: 502, headers });
    }

    return new Response(JSON.stringify({
      success: true,
      date,
      sport: sportInput,
      bookmaker_requested: bookmakerChoice,
      response: events,
      count: events.length,
      errors
    }), { status: 200, headers });

  } catch (error) {
    return new Response(JSON.stringify({
      success: false,
      error: "Unable to retrieve fixtures.",
      details: error.message
    }), { status: 500, headers });
  }
};
