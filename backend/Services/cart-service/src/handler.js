// 'use strict';

// const https = require("https");

// const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
// const { DynamoDBDocumentClient, GetCommand, PutCommand } = require("@aws-sdk/lib-dynamodb");

// const client = new DynamoDBClient({});
// const ddb = DynamoDBDocumentClient.from(client);

// const json = (statusCode, data) => ({
//     statusCode,
//     headers: {
//         "Content-Type": "application/json",
//         "Access-Control-Allow-Origin": "*",
//         "Access-Control-Allow-Headers": "*",
//         "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS"
//     },
//     body: JSON.stringify(data)
// });

// const parseBody = (event) => {
//     try { return event.body ? JSON.parse(event.body) : {}; }
//     catch { return {}; }
// };

// const httpsGetJson = (url) => new Promise((resolve, reject) => {
//     https.get(url, (res) => {
//         let data = "";
//         res.on("data", chunk => data += chunk);
//         res.on("end", () => {
//             try {
//                 const parsed = data ? JSON.parse(data) : {};
//                 resolve({ statusCode: res.statusCode, body: parsed });
//             } catch {
//                 reject(new Error("Invalid JSON from " + url));
//             }
//         });
//     }).on("error", reject);
// });

// const checkStock = async (productId, requestedQty) => {
//     const base = process.env.INVENTORY_API_BASE;
//     if (!base) return { ok: false, reason: "Missing env var INVENTORY_API_BASE" };

//     try {
//         const url = `${base}/inventory/${encodeURIComponent(productId)}`;
//         const resp = await httpsGetJson(url);

//         if (resp.statusCode !== 200) {
//             return { ok: false, reason: `Inventory service error (HTTP ${resp.statusCode})` };
//         }

//         const inv = resp.body || {};
//         const available = Number(inv.availableQty || 0);
//         const reserved = Number(inv.reservedQty || 0);
//         const free = available - reserved;

//         if (requestedQty > free) {
//             return { ok: false, reason: `Out of stock. Available: ${free}` };
//         }
//         return { ok: true, free };
//     } catch (err) {
//         console.error("Inventory service call failed:", err.message);
//         return { ok: false, reason: `Inventory service unavailable: ${err.message}` };
//     }
// };

// const getUserId = (event) => {
//     // For now: allow query param ?userId=U1001 (testing)
//     // Later: replace with Cognito JWT claim (event.requestContext.authorizer.jwt.claims.sub)
//     return event?.queryStringParameters?.userId || null;
// };

// const getPathParamAfter = (path, prefix) => {
//     // Example: path="/dev/cart/items/P001", prefix="/cart/items/"
//     const idx = path.indexOf(prefix);
//     if (idx === -1) return null;
//     const value = path.substring(idx + prefix.length);
//     return value ? decodeURIComponent(value) : null;
// };

// exports.handler = async (event) => {
//     const tableName = process.env.CART_TABLE;
//     if (!tableName) return json(500, { message: "Missing env var CART_TABLE" });

//     const method = event.httpMethod;
//     const path = event.path || "";

//     if (method === "OPTIONS") return json(200, { ok: true });

//     const userId = getUserId(event);
//     if (!userId) return json(400, { message: "Missing userId. Use ?userId=U1001 for now." });

//     const loadCart = async () => {
//         const res = await ddb.send(new GetCommand({
//             TableName: tableName,
//             Key: { userId }
//         }));
//         return res.Item || { userId, items: [], updatedAt: new Date().toISOString() };
//     };

//     const saveCart = async (cart) => {
//         cart.updatedAt = new Date().toISOString();
//         await ddb.send(new PutCommand({
//             TableName: tableName,
//             Item: cart
//         }));
//         return cart;
//     };

//     // ✅ GET /cart
//     if (method === "GET" && path.endsWith("/cart")) {
//         const cart = await loadCart();
//         return json(200, cart);
//     }

//     // ✅ DELETE /cart (clear)
//     if (method === "DELETE" && path.endsWith("/cart")) {
//         const emptyCart = await saveCart({ userId, items: [] });
//         return json(200, { message: "Cart cleared", cart: emptyCart });
//     }

//     // ✅ POST /cart/items (add item)
//     if (method === "POST" && path.endsWith("/cart/items")) {
//         const body = parseBody(event);
//         const { productId, qty, price } = body;

//         if (!productId || qty === undefined) {
//             return json(400, { message: "productId and qty are required" });
//         }

//         const requestedQty = Number(qty);
//         if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
//             return json(400, { message: "qty must be a positive number" });
//         }

//         const stock = await checkStock(productId, requestedQty);
//         if (!stock.ok) return json(400, { message: stock.reason, productId });

//         const cart = await loadCart();

//         const existing = cart.items.find(i => i.productId === productId);
//         if (existing) {
//             existing.qty += requestedQty;
//             if (price !== undefined) existing.price = Number(price);
//         } else {
//             cart.items.push({
//                 productId,
//                 qty: requestedQty,
//                 price: price !== undefined ? Number(price) : null
//             });
//         }

//         const saved = await saveCart(cart);
//         return json(200, { message: "Item added/updated", cart: saved });
//     }

//     // ✅ PUT /cart/items/{productId} (update qty)  <-- NOW includes stock check
//     if (method === "PUT" && path.includes("/cart/items/")) {
//         const productId = getPathParamAfter(path, "/cart/items/");
//         const body = parseBody(event);
//         const { qty } = body;

//         if (!productId || qty === undefined) {
//             return json(400, { message: "qty is required" });
//         }

//         const requestedQty = Number(qty);
//         if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
//             return json(400, { message: "qty must be a positive number" });
//         }

//         const stock = await checkStock(productId, requestedQty);
//         if (!stock.ok) return json(400, { message: stock.reason, productId });

//         const cart = await loadCart();
//         const existing = cart.items.find(i => i.productId === productId);
//         if (!existing) return json(404, { message: "Item not found in cart" });

//         existing.qty = requestedQty;
//         const saved = await saveCart(cart);
//         return json(200, { message: "Item quantity updated", cart: saved });
//     }

//     // ✅ DELETE /cart/items/{productId} (remove item)
//     if (method === "DELETE" && path.includes("/cart/items/")) {
//         const productId = getPathParamAfter(path, "/cart/items/");
//         if (!productId) return json(400, { message: "productId missing in path" });

//         const cart = await loadCart();
//         cart.items = cart.items.filter(i => i.productId !== productId);

//         const saved = await saveCart(cart);
//         return json(200, { message: "Item removed", cart: saved });
//     }

//     return json(404, { message: "Route not found", method, path });
// };


'use strict';

const https = require("https");

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
    DynamoDBDocumentClient,
    GetCommand,
    PutCommand,
    DeleteCommand
} = require("@aws-sdk/lib-dynamodb");

const client = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(client);

// ---------------- helpers ----------------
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

const getUserId = (event) => event?.queryStringParameters?.userId || null;

// Finds productId in paths like:
// /dev/cart/items/P001
function getProductIdFromPath(path = "") {
    const marker = "/cart/items/";
    const idx = path.indexOf(marker);
    if (idx === -1) return null;
    const tail = path.substring(idx + marker.length); // "P001"
    const parts = tail.split("/").filter(Boolean);
    return parts[0] ? decodeURIComponent(parts[0]) : null;
}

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

// Stock check using Inventory service:
// ✅ availableQty is already the free stock in your inventory service model
async function ensureStockAvailable(inventoryBase, productId, neededQty) {
    const url = `${inventoryBase}/inventory/${encodeURIComponent(productId)}`;
    const res = await httpsRequestJson("GET", url);

    if (res.statusCode !== 200) {
        return { ok: false, reason: "Inventory service error", details: res.body, url };
    }

    const inv = res.body || {};
    const available = Number(inv.availableQty || 0);

    if (!Number.isFinite(available) || available < neededQty) {
        return {
            ok: false,
            reason: "Out of stock",
            productId,
            availableQty: available,
            requestedQty: neededQty
        };
    }

    return { ok: true, availableQty: available };
}

function normalizeCartItem(item) {
    return {
        productId: String(item.productId),
        qty: Number(item.qty),
        price: item.price !== undefined ? Number(item.price) : 0
    };
}

// ---------------- main ----------------
exports.handler = async (event) => {
    const tableName = process.env.CART_TABLE;
    const inventoryBase = process.env.INVENTORY_API_BASE;

    if (!tableName) return json(500, { message: "Missing env var CART_TABLE" });
    if (!inventoryBase) return json(500, { message: "Missing env var INVENTORY_API_BASE" });

    const method = event.httpMethod;
    const path = event.path || "";

    if (method === "OPTIONS") return json(200, { ok: true });

    const userId = getUserId(event);

    // ✅ GET /cart?userId=U1001
    if (method === "GET" && path.endsWith("/cart")) {
        if (!userId) return json(400, { message: "Missing userId. Use ?userId=U1001" });

        const res = await ddb.send(new GetCommand({
            TableName: tableName,
            Key: { userId }
        }));

        const cart = res.Item || { userId, items: [], updatedAt: null };
        return json(200, cart);
    }

    // ✅ DELETE /cart?userId=U1001  (clear cart)
    if (method === "DELETE" && path.endsWith("/cart")) {
        if (!userId) return json(400, { message: "Missing userId. Use ?userId=U1001" });

        await ddb.send(new DeleteCommand({
            TableName: tableName,
            Key: { userId }
        }));

        return json(200, { message: "Cart cleared", userId });
    }

    // ✅ POST /cart/items?userId=U1001  body: {productId, qty, price}
    if (method === "POST" && path.endsWith("/cart/items")) {
        if (!userId) return json(400, { message: "Missing userId. Use ?userId=U1001" });

        const body = parseBody(event);
        const productId = body.productId;
        const qty = Number(body.qty);
        const price = body.price !== undefined ? Number(body.price) : 0;

        if (!productId) return json(400, { message: "Missing productId" });
        if (!Number.isFinite(qty) || qty <= 0) return json(400, { message: "qty must be a positive number" });
        if (!Number.isFinite(price) || price < 0) return json(400, { message: "price must be a number >= 0" });

        // Load existing cart
        const existing = await ddb.send(new GetCommand({
            TableName: tableName,
            Key: { userId }
        }));

        const cart = existing.Item || { userId, items: [] };
        const items = Array.isArray(cart.items) ? cart.items : [];

        // if item already exists -> increase qty
        const idx = items.findIndex(i => i.productId === productId);
        const currentQty = idx >= 0 ? Number(items[idx].qty || 0) : 0;
        const newQty = currentQty + qty;

        // Stock check: need the final qty for this product in cart
        const stock = await ensureStockAvailable(inventoryBase, productId, newQty);
        if (!stock.ok) return json(400, { message: stock.reason, ...stock });

        if (idx >= 0) {
            items[idx] = normalizeCartItem({ productId, qty: newQty, price: (price !== undefined ? price : items[idx].price) });
        } else {
            items.push(normalizeCartItem({ productId, qty, price }));
        }

        const updated = {
            userId,
            items,
            updatedAt: new Date().toISOString()
        };

        await ddb.send(new PutCommand({
            TableName: tableName,
            Item: updated
        }));

        return json(200, { message: "Item added to cart", cart: updated });
    }

    // ✅ PUT /cart/items/{productId}?userId=U1001  body: {qty, price?}
    if (method === "PUT" && path.includes("/cart/items/")) {
        if (!userId) return json(400, { message: "Missing userId. Use ?userId=U1001" });

        const productId = getProductIdFromPath(path);
        if (!productId) return json(400, { message: "Missing productId in path" });

        const body = parseBody(event);
        const qty = Number(body.qty);
        const price = body.price !== undefined ? Number(body.price) : undefined;

        if (!Number.isFinite(qty) || qty <= 0) return json(400, { message: "qty must be a positive number" });
        if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
            return json(400, { message: "price must be a number >= 0" });
        }

        // Stock check for requested qty
        const stock = await ensureStockAvailable(inventoryBase, productId, qty);
        if (!stock.ok) return json(400, { message: stock.reason, ...stock });

        const existing = await ddb.send(new GetCommand({
            TableName: tableName,
            Key: { userId }
        }));

        const cart = existing.Item || { userId, items: [] };
        const items = Array.isArray(cart.items) ? cart.items : [];

        const idx = items.findIndex(i => i.productId === productId);
        if (idx === -1) return json(404, { message: "Item not found in cart", productId });

        items[idx] = normalizeCartItem({
            productId,
            qty,
            price: price !== undefined ? price : items[idx].price
        });

        const updated = { userId, items, updatedAt: new Date().toISOString() };

        await ddb.send(new PutCommand({
            TableName: tableName,
            Item: updated
        }));

        return json(200, { message: "Cart item updated", cart: updated });
    }

    // ✅ DELETE /cart/items/{productId}?userId=U1001
    if (method === "DELETE" && path.includes("/cart/items/")) {
        if (!userId) return json(400, { message: "Missing userId. Use ?userId=U1001" });

        const productId = getProductIdFromPath(path);
        if (!productId) return json(400, { message: "Missing productId in path" });

        const existing = await ddb.send(new GetCommand({
            TableName: tableName,
            Key: { userId }
        }));

        const cart = existing.Item || { userId, items: [] };
        const items = Array.isArray(cart.items) ? cart.items : [];

        const newItems = items.filter(i => i.productId !== productId);

        const updated = { userId, items: newItems, updatedAt: new Date().toISOString() };

        await ddb.send(new PutCommand({
            TableName: tableName,
            Item: updated
        }));

        return json(200, { message: "Item removed", cart: updated });
    }

    return json(404, { message: "Route not found", method, path });
};

