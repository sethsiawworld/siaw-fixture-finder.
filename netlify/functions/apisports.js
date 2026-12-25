
export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    const url = new URL(request.url);
    const date = url.searchParams.get("date");
    const selectedSport = (
      url.searchParams.get("sport") || "all"
    ).toLowerCase();

    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return new Response(
        JSON.stringify({ error: "Please provide a valid date." }),
        { status: 400, headers }
      );
    }

    const apiKey = Netlify.env.get("API_SPORTS_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "API_SPORTS_KEY is not configured in Netlify."
        }),
        { status: 500, headers }
      );
    }

    const sports = [
      {
        key: "football",
        title: "Football",
        host: "https://v3.football.api-sports.io",
        endpoint: "fixtures"
      },
      {
        key: "afl",
        title: "AFL",
        host: "https://v1.afl.api-sports.io",
        endpoint: "games"
      },
      {
        key: "baseball",
        title: "Baseball",
        host: "https://v1.baseball.api-sports.io",
        endpoint: "games"
      },
      {
        key: "basketball",
        title: "Basketball",
        host: "https://v1.basketball.api-sports.io",
        endpoint: "games"
      },
      {
        key: "formula1",
        title: "Formula 1",
        host: "https://v1.formula-1.api-sports.io",
        endpoint: "races"
      },
      {
        key: "handball",
        title: "Handball",
        host: "https://v1.handball.api-sports.io",
        endpoint: "games"
      },
      {
        key: "hockey",
        title: "Hockey",
        host: "https://v1.hockey.api-sports.io",
        endpoint: "games"
      },
      {
        key: "mma",
        title: "MMA",
        host: "https://v1.mma.api-sports.io",
        endpoint: "fights"
      },
      {
        key: "nba",
        title: "NBA",
        host: "https://v2.nba.api-sports.io",
        endpoint: "games"
      },
      {
        key: "nfl",
        title: "American Football",
        host: "https://v1.american-football.api-sports.io",
        endpoint: "games"
      },
      {
        key: "rugby",
        title: "Rugby",
        host: "https://v1.rugby.api-sports.io",
        endpoint: "games"
      },
      {
        key: "volleyball",
        title: "Volleyball",
        host: "https://v1.volleyball.api-sports.io",
        endpoint: "games"
      }
    ];

    const requestedSports = selectedSport === "all"
      ? sports
      : sports.filter(sport => sport.key === selectedSport);

    if (requestedSports.length === 0) {
      return new Response(
        JSON.stringify({
          error: "Unsupported sport.",
          supportedSports: sports.map(s => s.key)
        }),
        { status: 400, headers }
      );
    }

    const results = await Promise.all(
      requestedSports.map(async sport => {
        try {
          const apiUrl = new URL(
            `${sport.host}/${sport.endpoint}`
          );

          apiUrl.searchParams.set("date", date);

          if (sport.key !== "nba") {
            apiUrl.searchParams.set("timezone", "Africa/Accra");
          }

          const response = await fetch(apiUrl, {
            headers: {
              "x-apisports-key": apiKey
            }
          });

          const data = await response.json().catch(() => ({}));

          if (!response.ok || (
            data.errors &&
            Object.keys(data.errors).length > 0
          )) {
            return {
              sport: sport.key,
              title: sport.title,
              success: false,
              status: response.status,
              error: data.errors || data.message ||
                "Provider request failed.",
              fixtures: []
            };
          }

          const events = Array.isArray(data.response)
            ? data.response
            : [];

          return {
            sport: sport.key,
            title: sport.title,
            success: true,
            count: events.length,
            fixtures: events.map(event => ({
              ...event,
              source: "API-Sports",
              sourceSport: sport.key,
              sourceSportTitle: sport.title
            }))
          };

        } catch (error) {
          return {
            sport: sport.key,
            title: sport.title,
            success: false,
            error: "Unable to retrieve this sport.",
            fixtures: []
          };
        }
      })
    );

    const allFixtures = results.flatMap(
      result => result.fixtures
    );

    return new Response(
      JSON.stringify({
        source: "API-Sports",
        date,
        requestedSports: requestedSports.map(s => s.key),
        totalFixtures: allFixtures.length,
        successfulSports: results
          .filter(r => r.success).map(r => r.sport),
        failedSports: results
          .filter(r => !r.success).map(r => r.sport),
        results,
        response: allFixtures
      }),
      { status: 200, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Unable to retrieve API-Sports fixtures."
      }),
      { status: 500, headers }
    );
  }
};
