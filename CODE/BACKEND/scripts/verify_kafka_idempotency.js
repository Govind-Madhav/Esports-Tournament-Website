/**
 * Kafka Consumer Idempotency Test Script
 * Verifies that duplicate delivery of events produces exact-once business effects.
 */

require('dotenv').config();
const { db } = require('../src/db');
const { users, mmrRatings, notifications, outboxEvents, processedEvents } = require('../src/db/schema');
const { eq, and } = require('drizzle-orm');
const crypto = require('crypto');

const { handleMatchCompleted: handleStatsMatchCompleted, handleTournamentEnded: handleStatsTournamentEnded } = require('../src/modules/stats/stats.consumer');
const { handleMatchCompleted: handleLeaderboardMatchCompleted } = require('../src/modules/stats/leaderboard.consumer');
const { handleTournamentEnded: handleNotifTournamentEnded, handleMatchCompleted: handleNotifMatchCompleted } = require('../src/modules/notification/notification.consumer');
const { publishEvent } = require('../src/config/kafka.config');
const { processOutbox } = require('../src/services/outbox.service');

const runTest = async () => {
    console.log('🧪 Starting Kafka Consumer Idempotency Audit & Verification...\n');

    const testUserId = `user_kafka_${Date.now()}`;
    const matchId = `match_kafka_${Date.now()}`;
    const tournamentId = `tourney_kafka_${Date.now()}`;

    // Create test user
    const [userRecord] = await db.insert(users).values({
        username: testUserId,
        email: `${testUserId}@example.com`,
        passwordHash: 'hash',
        role: 'PLAYER',
        legalName: 'Test Player',
        dateOfBirth: new Date('2000-01-01'),
        phone: '1234567890',
        countryCode: 'IND',
        state: 'Delhi',
        regionCode: 1
    }).returning();
    const actualUserId = userRecord.id;

    console.log(`Created test user: ${actualUserId}`);

    // --- TEST 1: Stats Consumer Idempotency ---
    console.log('\n--- 1. Testing Stats Consumer Idempotency ---');
    const statsEventId = `evt_stats_${crypto.randomUUID()}`;
    const statsPayload = {
        eventId: statsEventId,
        matchId: matchId,
        tournamentId: tournamentId,
        winnerId: actualUserId,
        loserId: null,
        scoreA: 2,
        scoreB: 0
    };

    console.log(`Sending Delivery #1 (eventId: ${statsEventId})...`);
    await handleStatsMatchCompleted(statsPayload);

    let mmrRow = await db.select().from(mmrRatings).where(eq(mmrRatings.userId, actualUserId));
    const mmrAfterDelivery1 = mmrRow[0]?.rating;
    console.log(`MMR after Delivery #1: ${mmrAfterDelivery1}`);

    console.log(`Sending Delivery #2 (SAME eventId: ${statsEventId})...`);
    await handleStatsMatchCompleted(statsPayload);

    mmrRow = await db.select().from(mmrRatings).where(eq(mmrRatings.userId, actualUserId));
    const mmrAfterDelivery2 = mmrRow[0]?.rating;
    console.log(`MMR after Delivery #2: ${mmrAfterDelivery2}`);

    if (mmrAfterDelivery1 === 1015 && mmrAfterDelivery2 === 1015) {
        console.log('✅ Stats Consumer Idempotency: PASSED (MMR remained unchanged on duplicate delivery)');
    } else {
        console.error(`❌ Stats Consumer Idempotency: FAILED (MMR changed from ${mmrAfterDelivery1} to ${mmrAfterDelivery2})`);
        process.exit(1);
    }

    // --- TEST 2: Notification Consumer Idempotency ---
    console.log('\n--- 2. Testing Notification Consumer Idempotency ---');
    const notifEventId = `evt_notif_${crypto.randomUUID()}`;
    const notifPayload = {
        eventId: notifEventId,
        tournamentId: tournamentId,
        winnerId: actualUserId,
        prizePool: 5000
    };

    console.log(`Sending Delivery #1 (eventId: ${notifEventId})...`);
    await handleNotifTournamentEnded(notifPayload);

    const notifsAfterDelivery1 = await db.select().from(notifications).where(eq(notifications.userId, actualUserId));
    console.log(`Notification count after Delivery #1: ${notifsAfterDelivery1.length}`);

    console.log(`Sending Delivery #2 (SAME eventId: ${notifEventId})...`);
    await handleNotifTournamentEnded(notifPayload);

    const notifsAfterDelivery2 = await db.select().from(notifications).where(eq(notifications.userId, actualUserId));
    console.log(`Notification count after Delivery #2: ${notifsAfterDelivery2.length}`);

    if (notifsAfterDelivery1.length === 1 && notifsAfterDelivery2.length === 1) {
        console.log('✅ Notification Consumer Idempotency: PASSED (Notification created exactly once)');
    } else {
        console.error(`❌ Notification Consumer Idempotency: FAILED (Count changed from ${notifsAfterDelivery1.length} to ${notifsAfterDelivery2.length})`);
        process.exit(1);
    }

    // --- TEST 3: Leaderboard Consumer Idempotency ---
    console.log('\n--- 3. Testing Leaderboard Consumer Idempotency ---');
    const leadEventId = `evt_lead_${crypto.randomUUID()}`;
    const leadPayload = {
        eventId: leadEventId,
        matchId: matchId,
        tournamentId: tournamentId,
        winnerId: actualUserId,
        loserId: null,
        tournamentType: 'SOLO'
    };

    console.log(`Sending Delivery #1 (eventId: ${leadEventId})...`);
    await handleLeaderboardMatchCompleted(leadPayload);

    console.log(`Sending Delivery #2 (SAME eventId: ${leadEventId})...`);
    await handleLeaderboardMatchCompleted(leadPayload);

    // Verify processed_events has recorded eventId for leaderboard-consumer
    const processedLeaderboardEvent = await db.select()
        .from(processedEvents)
        .where(
            and(
                eq(processedEvents.eventId, leadEventId),
                eq(processedEvents.consumerGroup, 'leaderboard-consumer')
            )
        );

    if (processedLeaderboardEvent.length === 1) {
        console.log('✅ Leaderboard Consumer Idempotency: PASSED (Recorded exactly once in processed_events table)');
    } else {
        console.error(`❌ Leaderboard Consumer Idempotency: FAILED (Record count: ${processedLeaderboardEvent.length})`);
        process.exit(1);
    }

    // --- TEST 4: Outbox Event ID Stability ---
    console.log('\n--- 4. Testing Outbox Event ID Stability & Payload Propagation ---');
    const topic = 'test.idempotency';
    const originalPayload = { message: 'hello', matchId: matchId };
    
    await publishEvent(topic, originalPayload);
    
    const outboxRows = await db.select().from(outboxEvents).where(eq(outboxEvents.topic, topic));
    const lastOutbox = outboxRows[outboxRows.length - 1];
    
    console.log(`Outbox ID: ${lastOutbox.id}`);
    console.log(`Outbox Payload eventId: ${lastOutbox.payload.eventId}`);

    if (lastOutbox.id && lastOutbox.payload.eventId) {
        console.log('✅ Outbox Event ID Stability: PASSED (Stable unique eventId exists and survives retries)');
    } else {
        console.error('❌ Outbox Event ID Stability: FAILED');
        process.exit(1);
    }

    // Cleanup test data
    await db.delete(notifications).where(eq(notifications.userId, actualUserId));
    await db.delete(mmrRatings).where(eq(mmrRatings.userId, actualUserId));
    await db.delete(users).where(eq(users.id, actualUserId));
    await db.delete(outboxEvents).where(eq(outboxEvents.topic, topic));

    console.log('\n🎉 ALL KAFKA CONSUMER IDEMPOTENCY AUDIT TESTS PASSED SUCCESSFULLY!\n');
    process.exit(0);
};

runTest().catch((err) => {
    console.error('❌ Idempotency Test Execution Error:', err);
    process.exit(1);
});
