
export const handler = async () => {
  const API_KEY = process.env.APIHUB_API_KEY;
  const BASE = "https://proxy.apihub.io/sportybet/v1";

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

  const requestStatuses = [];

  async function getJson(path, params = {}) {
    const url = new URL(`${BASE}${path}`);

    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    const response = await fetch(url, { headers });
    const body = await response.text();

    requestStatuses.push({
      endpoint: path,
      parameters: params,
      status: response.status
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
    }

    const parsed = JSON.parse(body);
    return parsed?.data ?? parsed;
  }

  const results = [];

  try {
    const sportsData = await getJson("/general/sports");

    const sports = Array.isArray(sportsData)
      ? sportsData
      : sportsData.sports ?? [];

    for (const sport of sports) {
      const result = {
        sport: sport.name,
        sportId: sport.id,
        categories: [],
        ghanaFound: false,
        ghanaCompetitions: [],
        errors: []
      };

      try {
        const data = await getJson(
          "/general/sport/categories",
          { sport_id: sport.id }
        );

        const categories = Array.isArray(data)
          ? data
          : data.categories ?? [];

        result.categories = categories.map(category => ({
          id: category.id,
          name: category.name,
          eventCount: category.eventSize ?? null
        }));

        const ghanaCategories = categories.filter(category =>
          String(category.name || "").toLowerCase().includes("ghana")
        );

        result.ghanaFound = ghanaCategories.length > 0;

        for (const category of ghanaCategories) {
          try {
            const tournamentData = await getJson(
              "/general/category/tournaments",
              {
                sport_id: sport.id,
                category_id: category.id
              }
            );

            const tournaments = Array.isArray(tournamentData)
              ? tournamentData
              : tournamentData.tournaments ?? [];

            result.ghanaCompetitions.push(...tournaments);
          } catch (error) {
            result.errors.push({
              operation: "Ghana tournament lookup",
              category: category.name,
              error: error.message
            });
          }
        }
      } catch (error) {
        result.errors.push({
          operation: "Category lookup",
          error: error.message
        });
      }

      results.push(result);
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "APIHub complete Ghana category coverage",
        sportsFound: sports.length,
        sportsChecked: results.length,
        successfulCategoryLookups: results.filter(
          result => result.categories.length > 0
        ).length,
        failedSports: results
          .filter(result => result.errors.length > 0)
          .map(result => ({
            sport: result.sport,
            errors: result.errors
          })),
        ghanaFoundInAnySport: results.some(
          result => result.ghanaFound
        ),
        sportsWithGhana: results
          .filter(result => result.ghanaFound)
          .map(result => result.sport),
        requestStatuses,
        results
      }, null, 2)
    };
  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: error.message,
        requestStatuses,
        partialResults: results
      }, null, 2)
    };
  }
};
