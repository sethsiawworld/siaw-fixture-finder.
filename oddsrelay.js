
export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    const url = new URL(request.url);
    const date = url.searchParams.get("date");

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return new Response(
        JSON.stringify({ error: "Please provide a valid date." }),
        { status: 400, headers }
      );
    }

    const apiKey = Netlify.env.get("ODDSRELAY_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "OddsRelay key is not configured." }),
        { status: 500, headers }
      );
    }

    const apiUrl = new URL(
      "https://api.oddsrelay.io/v2/odds/raw"
    );

    apiUrl.searchParams.set("region", "gh");
    apiUrl.searchParams.set("sports", "soccer");
    apiUrl.searchParams.set(
      "bookmakers",
      "sportybet_gh,footballcom_gh"
    );
    apiUrl.searchParams.set(
      "commenceTimeFrom",
      `${date}T00:00:00Z`
    );
    apiUrl.searchParams.set(
      "commenceTimeTo",
      `${date}T23:59:59Z`
    );
    apiUrl.searchParams.set("limit", "250");

    const response = await fetch(apiUrl, {
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Accept": "application/json"
      }
    });

    const data = await response.json();

    if (!response.ok) {
      return new Response(
        JSON.stringify({
          error: data.message || data.error || "OddsRelay request failed.",
          status: response.status
        }),
        { status: response.status, headers }
      );
    }

    const events = Array.isArray(data.data) ? data.data : [];

    const fixtures = events.map(event => ({
      ...event,
      fixture: {
        date: event.commence_time
      },
      teams: {
        home: { name: event.home_team },
        away: { name: event.away_team }
      }
    }));

    return new Response(
      JSON.stringify({
        response: fixtures,
        meta: data.meta || {},
        nextCursor: data.meta?.next_cursor || null,
        source: "OddsRelay Ghana"
      }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Unable to retrieve OddsRelay fixtures."
      }),
      { status: 500, headers }
    );
  }
};
