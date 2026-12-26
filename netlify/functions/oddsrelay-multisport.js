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

    const bookmaker = url.searchParams.get("bookmaker") || "sportybet_gh";
    const sport = url.searchParams.get("sport") || "football";
    const state = url.searchParams.get("state") || "upcoming";

    const allowedBookmakers = [
      "sportybet_gh",
      "football.com_gh"
    ];

    const allowedSports = [
      "football",
      "basketball",
      "american_football",
      "baseball",
      "cricket",
      "ice_hockey",
      "rugby_league",
      "rugby_union",
      "tennis"
    ];

    if (!allowedBookmakers.includes(bookmaker)) {
      return new Response(JSON.stringify({
        error: "Unsupported bookmaker."
      }), { status: 400, headers });
    }

    if (!allowedSports.includes(sport)) {
      return new Response(JSON.stringify({
        error: "Unsupported sport."
      }), { status: 400, headers });
    }

    if (!["upcoming", "live", "all"].includes(state)) {
      return new Response(JSON.stringify({
        error: "Invalid event state."
      }), { status: 400, headers });
    }

    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return new Response(JSON.stringify({
        error: "MBC_API_KEY is not configured."
      }), { status: 500, headers });
    }

    const apiUrl = new URL(
      "https://api.managebetcodes.app/v1/events"
    );

    apiUrl.searchParams.set("bookmaker", bookmaker);
    apiUrl.searchParams.set("sport", sport);
    apiUrl.searchParams.set("state", state);

    const response = await fetch(apiUrl, {
      headers: {
        "X-API-Key": apiKey
      }
    });

    const data = await response.json();

    return new Response(JSON.stringify({
      bookmaker,
      sport,
      state,
      provider_status: response.status,
      data
    }), {
      status: response.status,
      headers
    });

  } catch (error) {
    return new Response(JSON.stringify({
      error: "Unable to retrieve fixtures.",
      details: error.message
    }), {
      status: 500,
      headers
    });
  }
};
