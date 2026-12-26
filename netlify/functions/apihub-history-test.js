
export const handler = async () => {
  const key = process.env.APIHUB_API_KEY;

  if (!key) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "API key missing" })
    };
  }

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${key}`
  };

  async function getPage(page) {
    const url = new URL(
      "https://proxy.apihub.io/sportybet/v1/match/results"
    );

    url.searchParams.set("sport_id", "sr:sport:2");
    url.searchParams.set("date", "2026-12-24");
    url.searchParams.set("page", String(page));
    url.searchParams.set("page_size", "100");

    const response = await fetch(url, { headers });
    const raw = await response.text();

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = { raw: raw.slice(0, 3000) };
    }

    return {
      httpStatus: response.status,
      parsed
    };
  }

  try {
    const first = await getPage(1);

    const firstData =
      first.parsed?.data?.tournaments
        ? first.parsed.data
        : first.parsed;

    if (first.httpStatus !== 200 || !firstData?.tournaments) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          test: "APIHub basketball response structure check",
          firstPage: first
        }, null, 2)
      };
    }

    const totalPages = firstData.totalPages || 1;
    const pages = [first];

    for (let page = 2; page <= totalPages; page++) {
      pages.push(await getPage(page));
    }

    const tournaments = [];

    for (const result of pages) {
      const payload = result.parsed?.data?.tournaments
        ? result.parsed.data
        : result.parsed;

      if (result.httpStatus === 200) {
        tournaments.push(...(payload.tournaments || []));
      }
    }

    const countries = [
      ...new Set(
        tournaments.map(t => t.category?.name || "Unknown")
      )
    ].sort();

    const ghana = tournaments.filter(t =>
      /ghana/i.test(
        `${t.name || ""} ${t.category?.name || ""}`
      )
    );

    const eventCount = tournaments.reduce(
      (sum, t) => sum + (t.events || []).length,
      0
    );

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        test: "APIHub historical basketball coverage",
        sport: "Basketball",
        date: "2026-12-24",
        pagesRequested: pages.length,
        pageStatuses: pages.map(p => p.httpStatus),
        totalEventsReported: firstData.totalEvents ?? null,
        eventsRetrieved: eventCount,
        totalTournamentsFound: tournaments.length,
        countriesFound: countries,
        ghanaFound: ghana.length > 0,
        ghanaTournaments: ghana.map(t => ({
          name: t.name,
          category: t.category,
          eventCount: (t.events || []).length
        })),
        allTournaments: tournaments.map(t => ({
          name: t.name,
          category: t.category?.name || "Unknown",
          eventCount: (t.events || []).length
        }))
      }, null, 2)
    };
  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message })
    };
  }
};
