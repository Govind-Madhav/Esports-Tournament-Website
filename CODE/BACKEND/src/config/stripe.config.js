/**
 * Copyright (c) 2025 Titan E-sports. All rights reserved.
 */

const Stripe = require('stripe');

let stripeInstance = null;

const getStripeInstance = () => {
    if (stripeInstance) return stripeInstance;

    const apiKey = process.env.STRIPE_SECRET_KEY;
    if (!apiKey) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('STRIPE CRITICAL: STRIPE_SECRET_KEY is missing in environment variables');
        }
        console.warn('⚠️ Stripe API Secret Key (STRIPE_SECRET_KEY) is missing in environment variables');
        return null;
    }

    stripeInstance = new Stripe(apiKey, {
        apiVersion: '2023-10-16',
    });

    return stripeInstance;
};

module.exports = {
    getStripeInstance
};

