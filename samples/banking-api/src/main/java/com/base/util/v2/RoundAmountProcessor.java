package com.base.util.v2;

import com.base.BaseProcessor;
import org.apache.camel.Exchange;

/** Rounds the amount (demo file for StoryZLine; not real code). No component name: found by its class name. */
public class RoundAmountProcessor extends BaseProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("rounded", Boolean.TRUE);
    }
}
