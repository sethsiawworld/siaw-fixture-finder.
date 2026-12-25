export default async () => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    const apiKey = Netlify.env.get("ODDSRELAY_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "OddsRelay key is not configured."
        }),
        { status: 500, headers }
      );
    }

    const baseUrl = "https://api.oddsrelay.io/v2/sports";
    const sportsByKey = new Map();

    let cursor = null;
    let pagesLoaded = 0;
    const maxPages = 30;

    do {
      const apiUrl = new URL(baseUrl);
      apiUrl.searchParams.set("region", "gh");

      if (cursor) {
        apiUrl.searchParams.set("cursor", cursor);
      }

      const response = await fetch(apiUrl, {
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Accept": "application/json"
        }
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        return new Response(
          JSON.stringify({
            error: data.message || data.error ||
              "OddsRelay request failed.",
            status: response.status,
            pagesLoaded
          }),
          { status: response.status, headers }
        );
      }

      const entries = Array.isArray(data.data)
        ? data.data
        : [];

      for (const sport of entries) {
        if (sport.key) {
          sportsByKey.set(sport.key, sport);
        }
      }

      cursor = data.meta?.next_cursor || null;
      pagesLoaded++;

    } while (cursor && pagesLoaded < maxPages);

    return new Response(
      JSON.stringify({
        source: "OddsRelay",
        region: "gh",
        count: sportsByKey.size,
        pagesLoaded,
        complete: !cursor,
        nextCursor: cursor,
        data: Array.from(sportsByKey.values())
      }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Unable to retrieve OddsRelay sports."
      }),
      { status: 500, headers }
    );
  }
};
