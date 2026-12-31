export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  const SPORTS = [
    "american_football",
    "baseball",
    "basketball",
    "cricket",
    "ice_hockey",
    "rugby_league",
    "rugby_union",
    "soccer",
    "tennis"
  ];

  const ALL_BOOKMAKERS = [
    "sportybet_gh",
    "footballcom_gh"
  ];

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) {
      return false;
    }

    const parsed = new Date(value + "T00:00:00Z");

    return Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value;
  }

  function extractEvents(data) {
    if (Array.isArray(data.data)) return data.data;
    if (Array.isArray(data.response)) return data.response;
    if (Array.isArray(data.events)) return data.events;
    return [];
  }

  function getError(data, fallback) {
    return data.message ||
      data.error ||
      data.code ||
      fallback;
  }

  function normaliseHistoricalEvent(record, selectedBookmakers) {
    const event = record.event &&
      typeof record.event === "object"
      ? { ...record.event }
      : { ...record };

    const bookmakerRows =
      record.bookmakers ||
      event.bookmakers ||
      [];

    event.bookmakers = Array.isArray(bookmakerRows)
      ? bookmakerRows.filter(bookmaker =>
          selectedBookmakers.includes(bookmaker.key)
        )
      : [];

    event.source = "OddsRelay Ghana Historical";

    return event;
  }

  try {
    const url = new URL(request.url);

    const date = url.searchParams.get("date");
    const bookmakerChoice =
      url.searchParams.get("bookmaker") || "both";

    if (!validDate(date)) {
      return new Response(
        JSON.stringify({
          error: "Please provide a valid calendar date in YYYY-MM-DD format."
        }),
        { status: 400, headers }
      );
    }

    if (!["both", ...ALL_BOOKMAKERS].includes(bookmakerChoice)) {
      return new Response(
        JSON.stringify({
          error: "Invalid bookmaker selection."
        }),
        { status: 400, headers }
      );
    }

    const selectedBookmakers =
      bookmakerChoice === "both"
        ? [...ALL_BOOKMAKERS]
        : [bookmakerChoice];

    const apiKey = Netlify.env.get("ODDSRELAY_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "OddsRelay key is not configured."
        }),
        { status: 500, headers }
      );
    }

    const API_HEADERS = {
      "Authorization": `Bearer ${apiKey}`,
      "Accept": "application/json",
      "Accept-Encoding": "gzip"
    };

    async function readJSON(response) {
      return await response.json().catch(() => ({}));
    }

    async function getQuote(requestUrl) {
      const quoteUrl = new URL(requestUrl);
      quoteUrl.searchParams.set("quote", "true");

      const response = await fetch(quoteUrl, {
        headers: API_HEADERS
      });

      const quote = await readJSON(response);

      if (!response.ok) {
        throw new Error(
          getError(quote, "Unable to check historical/live request cost.") +
          " (HTTP " + response.status + ")"
        );
      }

      if (
        typeof quote.cost === "number" &&
        typeof quote.remaining === "number" &&
        quote.cost > quote.remaining
      ) {
        throw new Error(
          "Insufficient OddsRelay tokens. Quoted cost: " +
          quote.cost + "; remaining: " + quote.remaining
        );
      }

      return quote;
    }

    async function getPage(requestUrl) {
      const quote = await getQuote(requestUrl);

      const response = await fetch(requestUrl, {
        headers: API_HEADERS
      });

      const data = await readJSON(response);

      if (!response.ok) {
        throw new Error(
          getError(data, "OddsRelay request failed.") +
          " (HTTP " + response.status + ")"
        );
      }

      return {
        data,
        quote,
        cost: Number(
          response.headers.get("X-Tokens-Cost") || 0
        )
      };
    }

    // Ghana uses UTC+0.
    const today = new Date().toISOString().slice(0, 10);
    const isHistorical = date < today;

    const eventsById = new Map();

    let cursor = null;
    let nextCursor = null;
    let pagesLoaded = 0;
    let tokensSpent = 0;
    let lastQuote = null;
    let archiveComplete = true;

    const maxPages = 30;

    if (isHistorical) {
      const baseUrl = new URL(
        "https://api.oddsrelay.io/v2/historical/closing"
      );

      baseUrl.searchParams.set("region", "gh");
      baseUrl.searchParams.set("sports", SPORTS.join(","));
      baseUrl.searchParams.set(
        "bookmakers",
        selectedBookmakers.join(",")
      );
      baseUrl.searchParams.set("date", date);
      baseUrl.searchParams.set("limit", "50");

      do {
        const pageUrl = new URL(baseUrl);

        if (cursor) {
          pageUrl.searchParams.set("cursor", cursor);
        }

        const result = await getPage(pageUrl);
        const data = result.data;

        lastQuote = result.quote;
        tokensSpent += result.cost;

        const records = extractEvents(data);

        for (const record of records) {
          const event = normaliseHistoricalEvent(
            record,
            selectedBookmakers
          );

          if (!event.id || !event.bookmakers.length) continue;

          eventsById.set(String(event.id), event);
        }

        const meta = data.meta || {};

        nextCursor =
          meta.next_cursor ||
          data.next_cursor ||
          null;

        if (meta.complete === false) {
          archiveComplete = false;
        }

        cursor = nextCursor;
        pagesLoaded++;

      } while (nextCursor && pagesLoaded < maxPages);

    } else {
      const baseUrl = new URL(
        "https://api.oddsrelay.io/v2/odds/raw"
      );

      baseUrl.searchParams.set("region", "gh");
      baseUrl.searchParams.set("sports", SPORTS.join(","));
      baseUrl.searchParams.set(
        "bookmakers",
        selectedBookmakers.join(",")
      );
      baseUrl.searchParams.set(
        "commenceTimeFrom",
        date + "T00:00:00Z"
      );
      baseUrl.searchParams.set(
        "commenceTimeTo",
        date + "T23:59:59Z"
      );
      baseUrl.searchParams.set("limit", "250");

      do {
        const pageUrl = new URL(baseUrl);

        if (cursor) {
          pageUrl.searchParams.set("cursor", cursor);
        }

        const result = await getPage(pageUrl);
        const data = result.data;

        lastQuote = result.quote;
        tokensSpent += result.cost;

        const records = extractEvents(data);

        for (const event of records) {
          if (!event.id) continue;

          const selectedRows = (
            event.bookmakers || []
          ).filter(bookmaker =>
            selectedBookmakers.includes(bookmaker.key)
          );

          if (!selectedRows.length) continue;

          eventsById.set(String(event.id), {
            ...event,
            bookmakers: selectedRows,
            source: "OddsRelay Ghana Live"
          });
        }

        const meta = data.meta || {};

        nextCursor =
          meta.next_cursor ||
          data.next_cursor ||
          null;

        cursor = nextCursor;
        pagesLoaded++;

      } while (nextCursor && pagesLoaded < maxPages);
    }

    const fixtures = Array.from(eventsById.values());

    const sportCounts = {};

    const bookmakerCounts = {
      sportybet_gh: 0,
      footballcom_gh: 0
    };

    for (const event of fixtures) {
      const eventSport =
        event.sport_key ||
        event.sport ||
        event.competition_key ||
        "unknown";

      const sport = SPORTS.find(key =>
        eventSport === key ||
        eventSport.startsWith(key + "_")
      ) || eventSport;

      sportCounts[sport] =
        (sportCounts[sport] || 0) + 1;

      for (const bookmaker of event.bookmakers || []) {
        if (bookmakerCounts[bookmaker.key] !== undefined) {
          bookmakerCounts[bookmaker.key]++;
        }
      }
    }

    const complete = !nextCursor && archiveComplete;

    return new Response(
      JSON.stringify({
        source: isHistorical
          ? "OddsRelay Ghana Historical Closing"
          : "OddsRelay Ghana Live",
        region: "gh",
        date,
        historical: isHistorical,
        bookmakerSelection: bookmakerChoice,
        selectedBookmakers,
        historyNote: isHistorical
          ? "Past fixtures retrieved from the historical closing archive."
          : "Fixtures retrieved from the live raw feed.",
        sports: SPORTS,
        bookmakers: selectedBookmakers,
        totalEvents: fixtures.length,
        sportCounts,
        bookmakerCounts,
        pagesLoaded,
        complete,
        nextCursor,
        quotedCost: lastQuote?.cost ?? null,
        remainingTokens: lastQuote?.remaining ?? null,
        tokensSpent,
        response: fixtures
      }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: error.message ||
          "Unable to retrieve multi-sport fixtures."
      }),
      { status: 500, headers }
    );
  }
};
