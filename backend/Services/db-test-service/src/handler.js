'use strict';

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand, GetCommand } = require("@aws-sdk/lib-dynamodb");

const client = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(client);

exports.handler = async () => {
    const tableName = process.env.PRODUCTS_TABLE;

    // Sample item
    const productId = "P-DEMO-001";
    const item = {
        productId,
        name: "Demo Product",
        category: "Demo",
        price: 9.99,
        currency: "USD",
        createdAt: new Date().toISOString()
    };

    // Write
    await ddb.send(new PutCommand({
        TableName: tableName,
        Item: item
    }));

    // Read back
    const readResp = await ddb.send(new GetCommand({
        TableName: tableName,
        Key: { productId }
    }));

    return {
        statusCode: 200,
        headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "*"
        },
        body: JSON.stringify({
            message: "DynamoDB write + read success",
            wrote: item,
            read: readResp.Item || null
        })
    };
};
