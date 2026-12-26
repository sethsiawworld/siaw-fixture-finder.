
export const handler = async () => {
  const key = process.env.APIHUB_API_KEY;

  if (!key) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "API key missing" })
    };
  }

  try {
    const url = new URL(
      "https://proxy.apihub.io/sportybet/v1/match/upcoming"
    );

    url.searchParams.set("sport_id", "sr:sport:2");
    url.searchParams.set("page", "1");
    url.searchParams.set("page_size", "100");

    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${key}`
      }
    });

    const raw = await response.text();

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = { raw: raw.slice(0, 3000) };
    }

    const data = parsed?.data?.tournaments
      ? parsed.data
      : parsed;

    if (response.status !== 200 || !data?.tournaments) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          test: "APIHub upcoming basketball response",
          httpStatus: response.status,
          response: parsed
        }, null, 2)
      };
    }

    const tournaments = data.tournaments || [];

    const allEvents = tournaments.flatMap(t =>
      (t.events || []).map(e => ({
        ...e,
        tournamentName: t.name,
        categoryName: t.category?.name || "Unknown"
      }))
    );

    function describeEvent(e) {
      return {
        tournament: e.tournamentName,
        country: e.categoryName,
        eventId: e.id,
        gameId: e.gameId,
        homeTeam: e.homeTeam?.name,
        awayTeam: e.awayTeam?.name,
        startTimestamp: e.startTimestamp,
        kickoffGhana: e.startTimestamp
          ? new Date(e.startTimestamp * 1000)
              .toLocaleString("en-GB", {
                timeZone: "Africa/Accra",
                dateStyle: "short",
                timeStyle: "short"
              })
          : null,
        marketCount: e.markets?.length || 0,
        totalMarketSize: e.totalMarketSize ?? null,
        sampleMarkets: (e.markets || []).slice(0, 3)
      };
    }

    const sblEvents = allEvents.filter(e =>
      /SBL/i.test(e.tournamentName || "") &&
      /Saudi Arabia/i.test(e.categoryName || "")
    );

    const countries = [
      ...new Set(allEvents.map(e => e.categoryName))
    ].sort();

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        test: "APIHub upcoming basketball coverage",
        sport: "Basketball",
        httpStatus: response.status,
        page: data.page ?? 1,
        pageSize: data.pageSize ?? null,
        totalEventsReported: data.totalEvents ?? null,
        totalPages: data.totalPages ?? null,
        eventsRetrieved: allEvents.length,
        tournamentsFound: tournaments.length,
        countriesFound: countries,
        saudiArabiaFound: countries.includes("Saudi Arabia"),
        sblUpcomingEventsFound: sblEvents.length,
        sblUpcomingEvents: sblEvents.map(describeEvent),
        sampleUpcomingEvents: allEvents
          .slice(0, 30)
          .map(describeEvent)
      }, null, 2)
    };
  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message })
    };
  }
};
