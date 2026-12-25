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
        JSON.stringify({
          error: "Please provide a valid date."
        }),
        { status: 400, headers }
      );
    }

    const apiKey = Netlify.env.get("ODDSRELAY_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "OddsRelay key is not configured in Netlify."
        }),
        { status: 500, headers }
      );
    }

    const apiUrl = new URL(
      "https://api.oddsrelay.io/v2/odds/raw"
    );

    apiUrl.searchParams.set("region", "gh");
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

    const eventsById = new Map();

    let cursor = url.searchParams.get("cursor");
    let nextCursor = null;
    let pagesLoaded = 0;
    const maxPages = 30;

    do {
      const pageUrl = new URL(apiUrl);

      if (cursor) {
        pageUrl.searchParams.set("cursor", cursor);
      }

      const response = await fetch(pageUrl, {
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Accept": "application/json"
        }
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        return new Response(
          JSON.stringify({
            error:
              data.message ||
              data.error ||
              data.code ||
              "OddsRelay request failed.",
            status: response.status,
            pagesLoaded
          }),
          { status: response.status, headers }
        );
      }

      const events = Array.isArray(data.data)
        ? data.data
        : [];

      for (const event of events) {
        if (!event.id) continue;

        const selectedBookmakers = (
          event.bookmakers || []
        ).filter(bookmaker =>
          [
            "sportybet_gh",
            "footballcom_gh"
          ].includes(bookmaker.key)
        );

        if (selectedBookmakers.length === 0) continue;

        eventsById.set(event.id, {
          ...event,
          bookmakers: selectedBookmakers,
          source: "OddsRelay Ghana",
          fixture: {
            date: event.commence_time
          },
          teams: {
            home: { name: event.home_team },
            away: { name: event.away_team }
          }
        });
      }

      nextCursor = data.meta?.next_cursor || null;
      cursor = nextCursor;
      pagesLoaded++;

    } while (nextCursor && pagesLoaded < maxPages);

    const fixtures = Array.from(eventsById.values());

    const sportCounts = {};
    const bookmakerCounts = {
      sportybet_gh: 0,
      footballcom_gh: 0
    };

    for (const event of fixtures) {
      const sport = event.sport_key || "unknown";

      sportCounts[sport] = (sportCounts[sport] || 0) + 1;

      for (const bookmaker of event.bookmakers) {
        bookmakerCounts[bookmaker.key]++;
      }
    }

    return new Response(
      JSON.stringify({
        source: "OddsRelay Ghana",
        region: "gh",
        date,
        bookmakers: [
          "sportybet_gh",
          "footballcom_gh"
        ],
        totalEvents: fixtures.length,
        sportCounts,
        bookmakerCounts,
        pagesLoaded,
        complete: !nextCursor,
        nextCursor,
        response: fixtures
      }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Unable to retrieve multi-sport fixtures."
      }),
      { status: 500, headers }
    );
  }
};
