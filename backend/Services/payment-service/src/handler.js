'use strict';

const https = require("https");
const crypto = require("crypto");

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
    DynamoDBDocumentClient,
    GetCommand,
    PutCommand,
    UpdateCommand
} = require("@aws-sdk/lib-dynamodb");

const client = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(client);

const json = (statusCode, data) => ({
    statusCode,
    headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS"
    },
    body: JSON.stringify(data)
});

const parseBody = (event) => {
    try { return event.body ? JSON.parse(event.body) : {}; }
    catch { return {}; }
};

const httpsRequestJson = (method, url, body) => new Promise((resolve, reject) => {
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
        res.on("data", chunk => data += chunk);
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

// Parse routes like:
// /dev/payments
// /dev/payments/{paymentId}
function parsePaymentsPath(path = "") {
    const idx = path.indexOf("/payments");
    if (idx === -1) return { id: null, isRoot: false };

    const tail = path.substring(idx + "/payments".length); // "" OR "/P-xxx"
    const parts = tail.split("/").filter(Boolean);

    return {
        id: parts[0] || null,
        isRoot: parts.length === 0
    };
}

exports.handler = async (event) => {
    const paymentsTable = process.env.PAYMENTS_TABLE;
    const ordersTable = process.env.ORDERS_TABLE;
    const inventoryBase = process.env.INVENTORY_API_BASE;

    if (!paymentsTable) return json(500, { message: "Missing env var PAYMENTS_TABLE" });
    if (!ordersTable) return json(500, { message: "Missing env var ORDERS_TABLE" });
    if (!inventoryBase) return json(500, { message: "Missing env var INVENTORY_API_BASE" });

    const method = event.httpMethod;
    const path = event.path || "";

    if (method === "OPTIONS") return json(200, { ok: true });

    const { id, isRoot } = parsePaymentsPath(path);

    // ✅ POST /payments  (simulate payment)
    if (method === "POST" && isRoot) {
        const body = parseBody(event);

        const orderId = body.orderId;
        const status = String(body.status || "").toUpperCase(); // SUCCESS | FAILED

        if (!orderId) return json(400, { message: "Missing orderId" });
        if (!["SUCCESS", "FAILED"].includes(status)) {
            return json(400, { message: "status must be SUCCESS or FAILED" });
        }

        // 1) Load order
        const orderRes = await ddb.send(new GetCommand({
            TableName: ordersTable,
            Key: { orderId }
        }));

        const order = orderRes.Item;
        if (!order) return json(404, { message: "Order not found", orderId });

        // Optional: only allow payment if PENDING
        if (order.status && !["PENDING"].includes(order.status)) {
            return json(400, { message: "Order is not payable in current status", orderId, currentStatus: order.status });
        }

        // 2) Create payment record
        const paymentId = "PAY-" + crypto.randomUUID();
        const createdAt = new Date().toISOString();

        const paymentRecord = {
            paymentId,
            orderId,
            userId: order.userId || null,
            amount: order.totalAmount || 0,
            currency: order.currency || "USD",
            status, // SUCCESS | FAILED
            provider: "MOCK",
            createdAt
        };

        await ddb.send(new PutCommand({
            TableName: paymentsTable,
            Item: paymentRecord
        }));

        // 3) Update order status
        const newOrderStatus = status === "SUCCESS" ? "CONFIRMED" : "CANCELLED";

        await ddb.send(new UpdateCommand({
            TableName: ordersTable,
            Key: { orderId },
            UpdateExpression: "SET #s = :s, paymentId = :pid, updatedAt = :now",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
                ":s": newOrderStatus,
                ":pid": paymentId,
                ":now": new Date().toISOString()
            }
        }));

        // 4) If FAILED → release reserved inventory (best effort)
        let inventoryRelease = { attempted: false };
        if (status === "FAILED") {
            inventoryRelease.attempted = true;
            inventoryRelease.released = [];

            const items = Array.isArray(order.items) ? order.items : [];
            for (const it of items) {
                const productId = it.productId;
                const qty = Number(it.qty || 0);
                if (!productId || !Number.isFinite(qty) || qty <= 0) continue;

                try {
                    const relUrl = `${inventoryBase}/inventory/${encodeURIComponent(productId)}/release`;
                    const relRes = await httpsRequestJson("POST", relUrl, { qty });
                    inventoryRelease.released.push({
                        productId,
                        qty,
                        statusCode: relRes.statusCode,
                        response: relRes.body
                    });
                } catch (err) {
                    inventoryRelease.released.push({
                        productId,
                        qty,
                        error: err.message
                    });
                }
            }
        }

        return json(200, {
            message: "Payment processed",
            payment: paymentRecord,
            orderUpdate: { orderId, status: newOrderStatus },
            inventoryRelease
        });
    }

    // ✅ GET /payments/{paymentId}
    if (method === "GET" && id) {
        const res = await ddb.send(new GetCommand({
            TableName: paymentsTable,
            Key: { paymentId: id }
        }));

        if (!res.Item) return json(404, { message: "Payment not found", paymentId: id });
        return json(200, res.Item);
    }

    return json(404, { message: "Route not found", method, path });
};
