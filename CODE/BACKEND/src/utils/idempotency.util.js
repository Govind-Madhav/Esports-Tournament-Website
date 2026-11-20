/**
 * Idempotency Utility for Kafka Consumers
 * Atomically records eventId processing per consumer group in PostgreSQL.
 */
const { db } = require('../db');
const { processedEvents } = require('../db/schema');
const crypto = require('crypto');

/**
 * Attempt to claim an event for a consumer group using durable database records.
 * @param {string} eventId - Unique stable event identifier
 * @param {string} consumerGroup - Consumer group identifier (e.g. 'stats-service')
 * @param {object} [tx] - Optional Drizzle transaction client
 * @returns {Promise<boolean>} - True if event claimed (first delivery), False if duplicate event
 */
const claimEventProcessing = async (eventId, consumerGroup, tx = db) => {
    if (!eventId) {
        return true;
    }

    try {
        await tx.insert(processedEvents).values({
            id: crypto.randomUUID(),
            eventId: String(eventId),
            consumerGroup: String(consumerGroup),
            processedAt: new Date()
        });
        return true;
    } catch (err) {
        // Unique constraint violation on (event_id, consumer_group) indicates duplicate delivery
        if (
            err.code === '23505' ||
            err.constraint === 'processed_event_consumer_unique' ||
            (err.message && err.message.includes('processed_event_consumer_unique')) ||
            (err.message && err.message.includes('duplicate key'))
        ) {
            return false;
        }
        throw err;
    }
};

module.exports = {
    claimEventProcessing
};
