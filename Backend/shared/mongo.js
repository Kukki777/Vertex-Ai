import "dotenv/config";
import mongoose from "mongoose";

// Atlas connections from some networks take several seconds; give buffered
// operations more room than the 10s default so the first request cannot fail
// just because the connection is still opening.
mongoose.set("bufferTimeoutMS", 30000);

const connections = new Map();

export const getMongoConnection = (environmentKey) => {
  const uri = process.env[environmentKey] || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(`${environmentKey} or MONGODB_URI must be configured`);
  }

  if (!connections.has(uri)) {
    const connection = mongoose.createConnection(uri, { maxPoolSize: 5 });
    connections.set(uri, {
      connection,
      ready: connection.asPromise(),
    });
  }

  return connections.get(uri);
};

export const connectMongo = async (environmentKey) => {
  const { connection, ready } = getMongoConnection(environmentKey);
  if (connection.readyState !== 1) {
    await ready;
  }
  return connection;
};
