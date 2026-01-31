'use strict';

const https = require("https");
const crypto = require("crypto");

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
    DynamoDBDocumentClient,
    GetCommand,
    PutCommand,
    QueryCommand
} = require("@aws-sdk/lib-dynamodb");

const client = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(client);

// ---------- helpers ----------
const json = (statusCode, data) => ({
    statusCode,
    headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
    },
    body: JSON.stringify(data)
});

const parseBody = (event) => {
    try { return event.body ? JSON.parse(event.body) : {}; }
    catch { return {}; }
};

const getUserId = (event) =>
    event?.queryStringParameters?.userId || null;

const httpsRequestJson = (method, url, body) =>
    new Promise((resolve, reject) => {
        const u = new URL(url);
        const payload = body ? JSON.stringify(body) : null;

        const req = https.request({
            method,
            hostname: u.hostname,
            path: u.pathname + u.search,
            headers: payload ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload)
            } : {}
        }, (res) => {
            let data = "";
            res.on("data", d => data += d);
            res.on("end", () => {
                let parsed = {};
                try { parsed = data ? JSON.parse(data) : {}; }
                catch { parsed = { raw: data }; }
                resolve({ statusCode: res.statusCode, body: parsed });
            });
        });

        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });

// ---------- handler ----------
exports.handler = async (event) => {
    const tableName = process.env.ORDERS_TABLE;
    const gsiName = process.env.ORDERS_GSI1 || "GSI1-userId-createdAt";
    const cartBase = process.env.CART_API_BASE;
    const invBase = process.env.INVENTORY_API_BASE;

    if (!tableName || !cartBase || !invBase) {
        return json(500, { message: "Missing environment variables" });
    }

    const method = event.httpMethod;
    const path = event.path || "";

    if (method === "OPTIONS") return json(200, { ok: true });

    // ✅ POST /orders/checkout
    if (method === "POST" && path.endsWith("/orders/checkout")) {
        const userId = getUserId(event);
        if (!userId) return json(400, { message: "Missing userId" });

        // 1️⃣ Load cart
        const cartResp = await httpsRequestJson(
            "GET",
            `${cartBase}/cart?userId=${userId}`
        );

        const items = cartResp.body?.items || [];
        if (items.length === 0) {
            return json(400, { message: "Cart is empty" });
        }

        // 2️⃣ Reserve inventory
        const reserved = [];
        try {
            for (const it of items) {
                const r = await httpsRequestJson(
                    "POST",
                    `${invBase}/inventory/${it.productId}/reserve`,
                    { qty: it.qty }
                );
                if (r.statusCode !== 200) throw new Error("Reserve failed");
                reserved.push(it);
            }
        } catch (err) {
            // rollback
            for (const it of reserved) {
                await httpsRequestJson(
                    "POST",
                    `${invBase}/inventory/${it.productId}/release`,
                    { qty: it.qty }
                );
            }
            return json(400, { message: "Inventory reservation failed" });
        }

        // 3️⃣ Create order
        const orderId = "O-" + crypto.randomUUID();
        const createdAt = new Date().toISOString();

        const totalAmount = items.reduce(
            (sum, it) => sum + (Number(it.price) * Number(it.qty)), 0
        );

        const order = {
            orderId,
            userId,
            status: "PENDING",
            items,
            totalAmount: Number(totalAmount.toFixed(2)),
            currency: "USD",
            createdAt
        };

        await ddb.send(new PutCommand({
            TableName: tableName,
            Item: order
        }));

        // 4️⃣ Clear cart
        await httpsRequestJson(
            "DELETE",
            `${cartBase}/cart?userId=${userId}`
        );

        return json(200, { message: "Checkout successful", order });
    }

    // ✅ GET /orders
    if (method === "GET" && path.endsWith("/orders")) {
        const userId = getUserId(event);
        if (!userId) return json(400, { message: "Missing userId" });

        const res = await ddb.send(new QueryCommand({
            TableName: tableName,
            IndexName: gsiName,
            KeyConditionExpression: "userId = :u",
            ExpressionAttributeValues: { ":u": userId },
            ScanIndexForward: false
        }));

        return json(200, { items: res.Items || [] });
    }

    return json(404, { message: "Route not found" });
};
