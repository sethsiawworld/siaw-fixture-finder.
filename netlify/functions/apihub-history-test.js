
export const handler = async () => {
  const API_KEY = process.env.APIHUB_API_KEY;

  if (!API_KEY) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "APIHUB_API_KEY is missing." })
    };
  }

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${API_KEY}`
  };

  async function request(page) {
    const url = new URL(
      "https://proxy.apihub.io/sportybet/v1/match/results"
    );

    url.searchParams.set("sport_id", "sr:sport:1");
    url.searchParams.set("date", "2026-12-24");
    url.searchParams.set("page", String(page));
    url.searchParams.set("page_size", "100");

    const response = await fetch(url, { headers });
    const raw = await response.text();

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = { raw: raw.slice(0, 3000) };
    }

    return { status: response.status, data };
  }

  try {
    const first = await request(1);

    if (first.status !== 200) {
      return {
        statusCode: 200,
        body: JSON.stringify({
          step: "First page failed",
          result: first
        }, null, 2)
      };
    }

    const firstData = first.data?.data;
    const totalPages = firstData?.totalPages || 1;
    const pages = [first];

    for (let page = 2; page <= totalPages; page++) {
      pages.push(await request(page));
    }

    const tournaments = [];

    for (const result of pages) {
      if (result.status !== 200) continue;

      for (const tournament of result.data?.data?.tournaments || []) {
        tournaments.push({
          id: tournament.id,
          name: tournament.name,
          category: tournament.category?.name || "Unknown",
          categoryId: tournament.category?.id || null,
          eventCount: (tournament.events || []).length,
          events: (tournament.events || []).map(event => ({
            id: event.id,
            gameId: event.gameId,
            startTimestamp: event.startTimestamp,
            home: event.home?.name || event.homeTeam?.name || null,
            away: event.away?.name || event.awayTeam?.name || null,
            status: event.match_status?.stage || null
          }))
        });
      }
    }

    const countries = [...new Set(
      tournaments.map(t => t.category)
    )].sort();

    const ghanaTournaments = tournaments.filter(t =>
      /ghana/i.test(t.category) || /ghana/i.test(t.name)
    );

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        test: "APIHub complete historical football check",
        requestedDate: "2026-12-24",
        sport: "Football",
        pagesRequested: pages.length,
        pageStatuses: pages.map(p => p.status),
        totalEventsReported: firstData?.totalEvents ?? null,
        totalTournamentsFound: tournaments.length,
        countriesFound: countries,
        ghanaFound: ghanaTournaments.length > 0,
        ghanaTournaments,
        allTournaments: tournaments
      }, null, 2)
    };
  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: error.message
      })
    };
  }
};
