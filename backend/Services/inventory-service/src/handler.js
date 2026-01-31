'use strict';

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
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS"
  },
  body: JSON.stringify(data)
});

const parseBody = (event) => {
  try { return JSON.parse(event.body || "{}"); }
  catch { return {}; }
};

const parsePath = (path) => {
  const p = path.split("/inventory/")[1]?.split("/") || [];
  return { productId: p[0], action: p[1] };
};

exports.handler = async (event) => {
  const tableName = process.env.INVENTORY_TABLE;
  if (!tableName) return json(500, { message: "Missing INVENTORY_TABLE" });

  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });

  const { productId, action } = parsePath(event.path);

  // GET inventory
  if (event.httpMethod === "GET" && productId && !action) {
    const res = await ddb.send(new GetCommand({
      TableName: tableName,
      Key: { productId }
    }));
    return json(200, res.Item || { productId, availableQty: 0, reservedQty: 0 });
  }

  // PUT inventory
  if (event.httpMethod === "PUT" && productId && !action) {
    const body = parseBody(event);
    const item = {
      productId,
      availableQty: Number(body.availableQty || 0),
      reservedQty: Number(body.reservedQty || 0),
      updatedAt: new Date().toISOString()
    };
    await ddb.send(new PutCommand({
      TableName: tableName,
      Item: item
    }));
    return json(200, { message: "Inventory updated", inventory: item });
  }

  // POST reserve
  if (event.httpMethod === "POST" && action === "reserve") {
    const { qty } = parseBody(event);
    try {
      const res = await ddb.send(new UpdateCommand({
        TableName: tableName,
        Key: { productId },
        UpdateExpression:
          "SET availableQty = availableQty - :q, reservedQty = reservedQty + :q, updatedAt = :n",
        ConditionExpression: "availableQty >= :q",
        ExpressionAttributeValues: {
          ":q": Number(qty),
          ":n": new Date().toISOString()
        },
        ReturnValues: "ALL_NEW"
      }));
      return json(200, { message: "Reserved", inventory: res.Attributes });
    } catch {
      return json(400, { message: "Out of stock" });
    }
  }

  // POST release
  if (event.httpMethod === "POST" && action === "release") {
    const { qty } = parseBody(event);
    const res = await ddb.send(new UpdateCommand({
      TableName: tableName,
      Key: { productId },
      UpdateExpression:
        "SET availableQty = availableQty + :q, reservedQty = reservedQty - :q, updatedAt = :n",
      ExpressionAttributeValues: {
        ":q": Number(qty),
        ":n": new Date().toISOString()
      },
      ReturnValues: "ALL_NEW"
    }));
    return json(200, { message: "Released", inventory: res.Attributes });
  }

  return json(404, { message: "Route not found" });
};
