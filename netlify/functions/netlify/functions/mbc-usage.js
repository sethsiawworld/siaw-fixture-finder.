
export default async () => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };

  try {
    const apiKey = Netlify.env.get("MBC_API_KEY");

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "MBC_API_KEY is missing in Netlify." }),
        { status: 500, headers }
      );
    }

    const response = await fetch(
      "https://api.managebetcodes.app/v1/usage",
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
          "Accept": "application/json"
        }
      }
    );

    const data = await response.json();

    return new Response(JSON.stringify(data), {
      status: response.status,
      headers
    });

  } catch (error) {
    return new Response(
      JSON.stringify({ error: "Unable to check API usage." }),
      { status: 500, headers }
    );
  }
};
