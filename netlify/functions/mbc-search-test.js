
export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  try {
    const url = new URL(request.url);

    const bookmaker =
      url.searchParams.get("bookmaker") || "sportybet_gh";

    const allowedBookmakers = [
      "sportybet_gh",
      "football.com_gh"
    ];

    if (!allowedBookmakers.includes(bookmaker)) {
      return new Response(
        JSON.stringify({ error: "Unsupported bookmaker." }),
        { status: 400, headers }
      );
    }

    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "MBC_API_KEY is not configured." }),
        { status: 500, headers }
      );
    }

    const today = "2026-12-26";

    const response = await fetch(
      "https://api.managebetcodes.app/v1/events/search",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": apiKey
        },
        body: JSON.stringify({
          bookmaker,
          sport: "football",
          queries: [
            {
              q: "Aston Villa vs Leeds United",
              from: today,
              to: today,
              limit: 10
            }
          ]
        })
      }
    );

    const data = await response.json();

    return new Response(
      JSON.stringify({
        success: response.ok,
        bookmaker_requested: bookmaker,
        provider_status: response.status,
        result: data
      }),
      { status: response.status, headers }
    );

  } catch (error) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Unable to search fixtures.",
        details: error.message
      }),
      { status: 500, headers }
    );
  }
};
