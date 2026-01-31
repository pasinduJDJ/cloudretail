'use strict';

exports.handler = async (event) => {
    // Minimal health endpoint
    const body = {
        status: "ok",
        service: "health-service",
        timestamp: new Date().toISOString(),
        requestId: event?.requestContext?.requestId || null
    };

    return {
        statusCode: 200,
        headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",      // ok for now; tighten later
            "Access-Control-Allow-Headers": "*"
        },
        body: JSON.stringify(body)
    };
};
