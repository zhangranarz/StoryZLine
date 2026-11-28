package com.base.processor;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;

/**
 * Stops refunds above the daily limit (demo file for StoryZLine; not real code).
 * Used in routes as bean:refundLimitCheck, defined in spring/refund-beans.xml.
 */
public class RefundLimitCheck implements Processor {

    private static final long DAILY_LIMIT = 500_000;

    @Override
    public void process(Exchange exchange) throws Exception {
        Long amount = exchange.getIn().getHeader("amount", Long.class);
        if (amount != null && amount > DAILY_LIMIT) {
            throw new IllegalArgumentException("Refund above the daily limit");
        }
    }
}
