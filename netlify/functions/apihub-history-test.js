
export const handler = async () => {
  const API_KEY = process.env.APIHUB_API_KEY;

  if (!API_KEY) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "APIHUB_API_KEY is missing from Netlify environment variables." })
    };
  }

  const BASE_URL =
    "https://proxy.apihub.io/sportybet/v1/match/upcoming";

  const PAGE_SIZE = 100;
  const SPORT_ID = "sr:sport:2";

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${API_KEY}`
  };

  const pageStatuses = [];
  const allTournaments = [];
  const allEvents = [];

  let totalEventsReported = 0;
  let totalPages = 0;

  try {
    // First request discovers the total number of pages.
    const firstUrl = new URL(BASE_URL);
    firstUrl.searchParams.set("sport_id", SPORT_ID);
    firstUrl.searchParams.set("page", "1");
    firstUrl.searchParams.set("page_size", String(PAGE_SIZE));

    const firstResponse = await fetch(firstUrl, { headers });
    const firstText = await firstResponse.text();

    let firstParsed;
    try {
      firstParsed = JSON.parse(firstText);
    } catch {
      throw new Error("APIHub returned a non-JSON response on page 1.");
    }

    pageStatuses.push({
      page: 1,
      status: firstResponse.status
    });

    if (!firstResponse.ok) {
      throw new Error(`Page 1 failed with HTTP ${firstResponse.status}: ${firstText.slice(0, 500)}`);
    }

    const firstData =
      firstParsed?.data?.tournaments
        ? firstParsed.data
        : firstParsed;

    totalEventsReported =
      Number(firstData.totalEvents ?? firstData.total ?? 0);

    totalPages =
      Number(firstData.totalPages ?? firstData.pagination?.totalPages ?? 1);

    const collectPage = (data) => {
      const tournaments = Array.isArray(data.tournaments)
        ? data.tournaments
        : [];

      for (const tournament of tournaments) {
        allTournaments.push(tournament);

        const events = Array.isArray(tournament.events)
          ? tournament.events
          : [];

        for (const event of events) {
          allEvents.push({
            ...event,
            _tournamentName:
              tournament.name ??
              tournament.tournament?.name ??
              "Unknown tournament",
            _country:
              tournament.category?.name ??
              tournament.categoryName ??
              tournament.country ??
              "Unknown"
          });
        }
      }
    };

    collectPage(firstData);

    // Retrieve every remaining page.
    for (let page = 2; page <= totalPages; page++) {
      const url = new URL(BASE_URL);
      url.searchParams.set("sport_id", SPORT_ID);
      url.searchParams.set("page", String(page));
      url.searchParams.set("page_size", String(PAGE_SIZE));

      const response = await fetch(url, { headers });
      const responseText = await response.text();

      pageStatuses.push({
        page,
        status: response.status
      });

      if (!response.ok) {
        throw new Error(
          `Page ${page} failed with HTTP ${response.status}: ${responseText.slice(0, 500)}`
        );
      }

      let parsed;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        throw new Error(`Page ${page} returned invalid JSON.`);
      }

      const data =
        parsed?.data?.tournaments
          ? parsed.data
          : parsed;

      collectPage(data);
    }

    // Build country and competition summaries.
    const countryCounts = {};
    const tournamentCounts = {};

    for (const event of allEvents) {
      countryCounts[event._country] =
        (countryCounts[event._country] || 0) + 1;

      const key = `${event._country} — ${event._tournamentName}`;
      tournamentCounts[key] =
        (tournamentCounts[key] || 0) + 1;
    }

    const sblEvents = allEvents.filter(event => {
      const text = `${event._tournamentName} ${event._country}`.toLowerCase();
      return text.includes("sbl") ||
        (text.includes("saudi") && text.includes("basketball"));
    });

    const ghanaEvents = allEvents.filter(event => {
      const text = `${event._country} ${event._tournamentName}`.toLowerCase();
      return text.includes("ghana");
    });

    const eventsWithMarkets = allEvents.filter(event =>
      Number(event.totalMarketSize || 0) > 0 ||
      (Array.isArray(event.markets) && event.markets.length > 0)
    );

    const kickoffTimes = allEvents
      .map(event => Number(event.startTimestamp))
      .filter(timestamp => Number.isFinite(timestamp) && timestamp > 0)
      .sort((a, b) => a - b);

    const formatGhanaTime = timestamp =>
      new Date(timestamp * 1000).toISOString().replace("T", " ").slice(0, 16);

    const sampleEvents = allEvents.slice(0, 15).map(event => ({
      eventId: event.id ?? event.eventId ?? null,
      gameId: event.gameId ?? null,
      tournament: event._tournamentName,
      country: event._country,
      kickoffGhanaTime: event.startTimestamp
        ? formatGhanaTime(Number(event.startTimestamp))
        : null,
      home: event.homeTeam?.name ?? null,
      away: event.awayTeam?.name ?? null,
      marketCount: Array.isArray(event.markets)
        ? event.markets.length
        : null,
      totalMarketSize: event.totalMarketSize ?? null
    }));

    const responseBody = {
      test: "APIHub complete upcoming basketball coverage",
      sport: "Basketball",
      pagesRequested: totalPages,
      pageStatuses,
      totalEventsReported,
      eventsRetrieved: allEvents.length,
      tournamentsFound: allTournaments.length,
      countriesFound: Object.keys(countryCounts).sort(),
      countryEventCounts: countryCounts,
      tournamentEventCounts: tournamentCounts,
      ghanaFound: ghanaEvents.length > 0,
      ghanaEvents,
      saudiArabiaSBLFound: sblEvents.length > 0,
      saudiArabiaSBLEvents: sblEvents,
      eventsWithMarkets: eventsWithMarkets.length,
      eventsWithoutMarkets: allEvents.length - eventsWithMarkets.length,
      earliestKickoffGhanaTime: kickoffTimes.length
        ? formatGhanaTime(kickoffTimes[0])
        : null,
      latestKickoffGhanaTime: kickoffTimes.length
        ? formatGhanaTime(kickoffTimes[kickoffTimes.length - 1])
        : null,
      sampleEvents
    };

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(responseBody, null, 2)
    };

  } catch (error) {
    return {
      statusCode: 500,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "APIHub complete upcoming basketball coverage",
        error: error.message,
        pageStatuses
      }, null, 2)
    };
  }
};
