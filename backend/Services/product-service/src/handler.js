'use strict';

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, ScanCommand, GetCommand, PutCommand } = require("@aws-sdk/lib-dynamodb");

const { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const ddbClient = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(ddbClient);

const s3 = new S3Client({});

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

async function attachImageUrl(item, bucket, expiresIn) {
    if (!item || !item.imageKey) return item;

    const cmd = new GetObjectCommand({
        Bucket: bucket,
        Key: item.imageKey
    });

    const url = await getSignedUrl(s3, cmd, { expiresIn });
    return { ...item, imageUrl: url };
}

exports.handler = async (event) => {
    const tableName = process.env.PRODUCTS_TABLE;
    const bucket = process.env.S3_BUCKET;
    const expiresIn = Number(process.env.SIGNED_URL_EXPIRES || 300); // seconds (default 5 mins)

    if (!tableName) return json(500, { message: "Missing env var PRODUCTS_TABLE" });
    if (!bucket) return json(500, { message: "Missing env var S3_BUCKET" });

    const method = event.httpMethod;
    const path = event.path || "";

    if (method === "OPTIONS") return json(200, { ok: true });

    // ✅ GET /products (list)
    if (method === "GET" && path.endsWith("/products")) {
        const result = await ddb.send(new ScanCommand({
            TableName: tableName,
            Limit: 50
        }));

        const items = result.Items || [];
        const withUrls = await Promise.all(items.map(i => attachImageUrl(i, bucket, expiresIn)));

        return json(200, { items: withUrls, count: withUrls.length });
    }

    // ✅ GET /products/{productId}
    if (method === "GET" && path.includes("/products/")) {
        const productId = path.split("/products/")[1];
        if (!productId) return json(400, { message: "productId missing in path" });

        const result = await ddb.send(new GetCommand({
            TableName: tableName,
            Key: { productId }
        }));

        if (!result.Item) return json(404, { message: "Product not found" });

        const withUrl = await attachImageUrl(result.Item, bucket, expiresIn);
        return json(200, withUrl);
    }

    // ✅ POST /products (create)
    if (method === "POST" && path.endsWith("/products")) {
        const body = parseBody(event);

        const productId = body.productId;
        if (!productId) return json(400, { message: "productId is required" });

        const item = {
            productId,
            name: body.name || null,
            category: body.category || null,
            price: body.price !== undefined ? Number(body.price) : null,
            currency: body.currency || "USD",
            imageKey: body.imageKey || null,   // ex: products/P001.jpg
            createdAt: new Date().toISOString()
        };

        await ddb.send(new PutCommand({
            TableName: tableName,
            Item: item
        }));

        const withUrl = await attachImageUrl(item, bucket, expiresIn);
        return json(201, { message: "Product created", product: withUrl });
    }

    return json(404, { message: "Route not found", method, path });
};
