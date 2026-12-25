export default async () => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    const apiKey = Netlify.env.get("ODDSRELAY_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "OddsRelay key is not configured." }),
        { status: 500, headers }
      );
    }

    const apiUrl = new URL(
      "https://api.oddsrelay.io/v2/sports"
    );

    apiUrl.searchParams.set("region", "gh");

    const response = await fetch(apiUrl, {
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Accept": "application/json"
      }
    });

    const data = await response.json().catch(() => ({}));

    return new Response(JSON.stringify(data), {
      status: response.status,
      headers
    });

  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Unable to retrieve OddsRelay sports."
      }),
      { status: 500, headers }
    );
  }
};
