package com.base.remittance;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;
import org.springframework.stereotype.Component;

/** Adds the remittance fee (demo file for StoryZLine; not real code). A processor in a folder named after the business. */
@Component("remittanceFee")
public class RemittanceFeeProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        exchange.setProperty("fee", 5);
    }
}
