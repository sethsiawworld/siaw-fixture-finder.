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
        JSON.stringify({ error: "Please provide a valid date." }),
        { status: 400, headers }
      );
    }

    const apiKey = Netlify.env.get("API_FOOTBALL_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "API key is not configured in Netlify." }),
        { status: 500, headers }
      );
    }

    const apiUrl = new URL(
      "https://v3.football.api-sports.io/fixtures"
    );

    apiUrl.searchParams.set("date", date);

    const response = await fetch(apiUrl, {
      headers: {
        "x-apisports-key": apiKey
      }
    });

    const data = await response.json();

    return new Response(JSON.stringify(data), {
      status: response.status,
      headers
    });

  } catch (error) {
    return new Response(
      JSON.stringify({ error: "Unable to load fixtures. Please try again." }),
      { status: 500, headers }
    );
  }
};
