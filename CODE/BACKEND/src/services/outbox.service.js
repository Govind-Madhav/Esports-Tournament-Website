/**
 * Copyright (c) 2025 Titan E-sports. All rights reserved.
 * Outbox Service & Worker Processor
 * Drains PENDING/FAILED events from outbox_events table and publishes them to Kafka.
 */

const { db } = require('../db');
const { outboxEvents } = require('../db/schema');
const { eq, or, lt, and, asc } = require('drizzle-orm');

let isProcessing = false;
let outboxTimer = null;

/**
 * Process all pending/failed outbox events
 */
const processOutbox = async () => {
    if (isProcessing) return;
    isProcessing = true;

    try {
        const { getProducer, kafkaEnabled } = require('../config/kafka.config');
        if (!kafkaEnabled) {
            isProcessing = false;
            return;
        }

        const pendingEvents = await db.select()
            .from(outboxEvents)
            .where(
                and(
                    or(eq(outboxEvents.status, 'PENDING'), eq(outboxEvents.status, 'FAILED')),
                    lt(outboxEvents.retryCount, 5)
                )
            )
            .orderBy(asc(outboxEvents.createdAt))
            .limit(20);

        if (!pendingEvents.length) {
            isProcessing = false;
            return;
        }

        let producer = null;
        try {
            producer = await getProducer();
        } catch (connErr) {
            console.warn('⚠️ Outbox Worker: Kafka producer connection unavailable:', connErr.message);
            for (const event of pendingEvents) {
                const nextRetry = event.retryCount + 1;
                await db.update(outboxEvents)
                    .set({
                        retryCount: nextRetry,
                        status: nextRetry >= 5 ? 'FAILED' : 'PENDING',
                        lastError: `Kafka connection failed: ${connErr.message}`
                    })
                    .where(eq(outboxEvents.id, event.id));
            }
            isProcessing = false;
            return;
        }

        if (!producer) {
            isProcessing = false;
            return;
        }

        for (const event of pendingEvents) {
            try {
                let payloadObj = typeof event.payload === 'string' ? JSON.parse(event.payload) : (event.payload || {});
                if (payloadObj && typeof payloadObj === 'object') {
                    payloadObj.eventId = payloadObj.eventId || payloadObj.id || event.id;
                }
                const payload = JSON.stringify(payloadObj);
                await producer.send({
                    topic: event.topic,
                    messages: [{ value: payload }]
                });

                await db.update(outboxEvents)
                    .set({
                        status: 'SENT',
                        processedAt: new Date(),
                        lastError: null
                    })
                    .where(eq(outboxEvents.id, event.id));

                console.log(`✅ Outbox Worker: Sent event [${event.id}] to topic [${event.topic}]`);
            } catch (err) {
                const nextRetry = event.retryCount + 1;
                await db.update(outboxEvents)
                    .set({
                        retryCount: nextRetry,
                        status: nextRetry >= 5 ? 'FAILED' : 'PENDING',
                        lastError: err.message
                    })
                    .where(eq(outboxEvents.id, event.id));

                console.error(`❌ Outbox Worker: Failed to send event [${event.id}] (attempt ${nextRetry}/5): ${err.message}`);
            }
        }
    } catch (err) {
        console.error('❌ Outbox Worker error:', err.message);
    } finally {
        isProcessing = false;
    }
};

/**
 * Start recurring outbox processor worker
 * @param {number} intervalMs - Polling interval in ms (default: 10000ms)
 */
const startOutboxWorker = (intervalMs = 10000) => {
    if (outboxTimer) clearInterval(outboxTimer);
    console.log(`⚙️ Outbox Worker: Started (polling every ${intervalMs}ms)`);
    // Run initial process pass
    processOutbox().catch(err => console.error('Outbox initial pass error:', err.message));
    outboxTimer = setInterval(() => {
        processOutbox().catch(err => console.error('Outbox poll error:', err.message));
    }, intervalMs);
};

/**
 * Stop outbox processor worker
 */
const stopOutboxWorker = () => {
    if (outboxTimer) {
        clearInterval(outboxTimer);
        outboxTimer = null;
        console.log('🛑 Outbox Worker: Stopped');
    }
};

module.exports = {
    processOutbox,
    startOutboxWorker,
    stopOutboxWorker
};
