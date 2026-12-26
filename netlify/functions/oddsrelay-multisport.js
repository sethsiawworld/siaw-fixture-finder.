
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
      return new Response(
        JSON.stringify({
          success: false,
          error: "A valid date is required."
        }),
        { status: 400, headers }
      );
    }

    if (!sports[sportInput]) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Unsupported sport."
        }),
        { status: 400, headers }
      );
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
      return new Response(
        JSON.stringify({
          success: false,
          error: "Unsupported bookmaker selection."
        }),
        { status: 400, headers }
      );
    }

    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "MBC_API_KEY is not configured."
        }),
        { status: 500, headers }
      );
    }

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
              sport: sports[sportInput],
              queries: [
                {
                  state: "upcoming",
                  from: date,
                  to: date,
                  limit: 50
                }
              ],
              include_unbookable: false,
              detail: "compact"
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

        const events = (data.results || []).flatMap(
          result => result.events || []
        );

        return {
          bookmaker: frontendKey,
          success: true,
          events: events.map(event => ({
            ...event,
            id: event.event_id,
            event_id: event.event_id,
            sport: sportInput,
            league: event.league || "",
            competitionId: event.league || "",
            date: event.kickoff
              ? event.kickoff.slice(0, 10)
              : "",
            source: frontendKey,
            bookmaker: frontendKey
          }))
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

    return new Response(
      JSON.stringify({
        success: results.some(result => result.success),
        date,
        sport: sportInput,
        bookmaker_requested: bookmakerChoice,
        response: events,
        count: events.length,
        errors
      }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Unable to retrieve fixtures.",
        details: error.message
      }),
      { status: 500, headers }
    );
  }
};
