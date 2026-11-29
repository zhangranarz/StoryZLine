package com.base.processor.v1;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;
import org.springframework.stereotype.Component;

/** Submits a payment, version 1 (demo file for StoryZLine; not real code). In a subfolder of processor. */
@Component("submitProcessor")
public class SubmitProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        exchange.setProperty("apiVersion", "1");
    }
}
