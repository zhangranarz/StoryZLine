package com.spl.core.processor;

import org.apache.camel.Exchange;
import org.springframework.stereotype.Component;

/** Writes the audit line (demo file for StoryZLine; not real code). */
@Component("splAudit")
public class SplAuditProcessor extends BaseSplProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("audited", true);
    }
}
