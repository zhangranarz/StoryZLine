package com.base.remittance.v2;

import com.base.BaseProcessor;
import org.apache.camel.Exchange;
import org.springframework.stereotype.Component;

/** Looks up the exchange rate (demo file for StoryZLine; not real code). In a version folder under remittance. */
@Component("remittanceRate")
public class RemittanceRateProcessor extends BaseProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("rate", 1.35);
    }
}
