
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

  const statuses = [];

  async function getJson(path, params = {}) {
    const url = new URL(`${BASE}${path}`);

    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    const response = await fetch(url, { headers });
    const text = await response.text();

    statuses.push({
      endpoint: path,
      parameters: params,
      status: response.status
    });

    if (!response.ok) {
      throw new Error(
        `${path} failed with HTTP ${response.status}: ${text.slice(0, 400)}`
      );
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${path} returned invalid JSON.`);
    }

    return parsed?.data ?? parsed;
  }

  try {
    // First retrieve all sports currently available.
    const sportsData = await getJson("/general/sports");

    const sports = Array.isArray(sportsData)
      ? sportsData
      : sportsData.sports ?? [];

    const results = [];

    // Check the countries/categories for every available sport.
    for (const sport of sports) {
      const categoriesData = await getJson(
        "/general/sport/categories",
        { sport_id: sport.id }
      );

      const categories = Array.isArray(categoriesData)
        ? categoriesData
        : categoriesData.categories ?? [];

      const ghanaCategories = categories.filter(category =>
        String(category.name || "")
          .toLowerCase()
          .includes("ghana")
      );

      const ghanaCompetitions = [];

      // If Ghana exists, inspect its competitions.
      for (const category of ghanaCategories) {
        const tournamentsData = await getJson(
          "/general/category/tournaments",
          {
            sport_id: sport.id,
            category_id: category.id
          }
        );

        const tournaments = Array.isArray(tournamentsData)
          ? tournamentsData
          : tournamentsData.tournaments ?? [];

        ghanaCompetitions.push(...tournaments);
      }

      results.push({
        sport: sport.name,
        sportId: sport.id,
        providerEventCount: sport.eventSize ?? null,
        categoriesFound: categories.length,
        countries: categories.map(category => ({
          name: category.name,
          eventCount: category.eventSize ?? null
        })),
        ghanaFound: ghanaCategories.length > 0,
        ghanaCategories,
        ghanaCompetitions
      });
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "APIHub Ghana coverage across all available sports",
        sportsFound: sports.length,
        sportsChecked: results.length,
        totalRequests: statuses.length,
        requestStatuses: statuses,
        ghanaFoundInAnySport: results.some(
          result => result.ghanaFound
        ),
        sportsWithGhana: results
          .filter(result => result.ghanaFound)
          .map(result => result.sport),
        results
      }, null, 2)
    };

  } catch (error) {
    return {
      statusCode: 500,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        test: "APIHub Ghana coverage across all available sports",
        error: error.message,
        requestStatuses: statuses
      }, null, 2)
    };
  }
};
