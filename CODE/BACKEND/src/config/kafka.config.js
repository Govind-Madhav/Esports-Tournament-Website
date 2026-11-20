/**
 * Copyright (c) 2025 Titan E-sports. All rights reserved.
 * Kafka configuration — KafkaJS client, producer, and consumer factory.
 * Gracefully disabled when KAFKA_BROKER env var is not set.
 */

const { Kafka, logLevel } = require('kafkajs');

const KAFKA_BROKER = process.env.KAFKA_BROKER || null;
const KAFKA_CLIENT_ID = process.env.KAFKA_CLIENT_ID || 'titan-arena-backend';

let kafka = null;
let producer = null;
let kafkaEnabled = false;

if (KAFKA_BROKER) {
    kafka = new Kafka({
        clientId: KAFKA_CLIENT_ID,
        brokers: [KAFKA_BROKER],
        logLevel: logLevel.WARN,
        retry: {
            initialRetryTime: 300,
            retries: 5
        }
    });
    kafkaEnabled = true;
    console.log(`✅ Kafka: Configured — broker: ${KAFKA_BROKER}`);
} else {
    console.warn('⚠️  Kafka: KAFKA_BROKER not set — event publishing disabled (local dev mode)');
}

/**
 * Connect and return the singleton producer.
 * Safe to call multiple times — connects only once.
 */
const getProducer = async () => {
    if (!kafkaEnabled) return null;
    if (!producer) {
        producer = kafka.producer();
        await producer.connect();
        console.log('✅ Kafka Producer: Connected');
    }
    return producer;
};

/**
 * Publish a message to a Kafka topic using the Outbox Pattern.
 * Saves failed/offline events to outbox_events DB table for retry reliability.
 * @param {string} topic
 * @param {object} payload - Will be JSON-serialized as the message value
 */
const crypto = require('crypto');

const publishEvent = async (topic, payload) => {
    const { db } = require('../db');
    const { outboxEvents } = require('../db/schema');

    // Ensure payload object has a stable eventId
    if (payload && typeof payload === 'object') {
        payload.eventId = payload.eventId || payload.id || crypto.randomUUID();
    }

    if (!kafkaEnabled) {
        try {
            await db.insert(outboxEvents).values({
                topic,
                payload,
                status: 'PENDING',
                lastError: 'Kafka disabled/offline'
            });
            console.log(`📦 Outbox: Event queued for topic [${topic}] (Kafka offline)`);
        } catch (dbErr) {
            console.error(`❌ Outbox DB store error [${topic}]:`, dbErr.message);
        }
        return;
    }

    try {
        const prod = await getProducer();
        await prod.send({
            topic,
            messages: [{ value: JSON.stringify(payload) }]
        });
        console.log(`📤 Kafka: Published to [${topic}]`, payload);
    } catch (err) {
        console.error(`❌ Kafka publish error [${topic}]:`, err.message);
        try {
            await db.insert(outboxEvents).values({
                topic,
                payload,
                status: 'PENDING',
                lastError: err.message
            });
            console.log(`📦 Outbox: Event queued for retry [${topic}]`);
        } catch (dbErr) {
            console.error(`❌ Outbox DB store error [${topic}]:`, dbErr.message);
        }
    }
};

/**
 * Create a new consumer for a given group ID.
 * Returns null if Kafka is disabled.
 * @param {string} groupId
 */
const createConsumer = (groupId) => {
    if (!kafkaEnabled) return null;
    return kafka.consumer({ groupId });
};

/**
 * Disconnect the producer — call during graceful shutdown.
 */
const disconnectProducer = async () => {
    if (producer) {
        await producer.disconnect();
        console.log('🔒 Kafka Producer: Disconnected');
    }
};

module.exports = {
    kafkaEnabled,
    getProducer,
    publishEvent,
    createConsumer,
    disconnectProducer
};
