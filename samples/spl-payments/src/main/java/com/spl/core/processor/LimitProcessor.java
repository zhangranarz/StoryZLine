package com.spl.core.processor;

import org.apache.camel.Exchange;

/** The limit for payments: replaces the class of the same name in spl-core (demo file for StoryZLine; not real code). */
public class LimitProcessor extends BaseSplProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("limit", 5000);
    }
}
