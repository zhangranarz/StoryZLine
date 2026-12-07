package com.spl.core.processor;

import org.apache.camel.Exchange;

/** The default limit (demo file for StoryZLine; not real code). */
public class LimitProcessor extends BaseSplProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("limit", 1000);
    }
}
