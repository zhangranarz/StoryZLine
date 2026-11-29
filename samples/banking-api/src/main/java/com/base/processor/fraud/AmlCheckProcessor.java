package com.base.processor.fraud;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;
import org.springframework.stereotype.Component;

/** Anti-money-laundering check (demo file for StoryZLine; not real code). A component with Spring's default name. */
@Component
public class AmlCheckProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        exchange.setProperty("amlChecked", Boolean.TRUE);
    }
}
