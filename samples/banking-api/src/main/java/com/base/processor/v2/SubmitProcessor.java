package com.base.processor.v2;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;

/** Submits a payment, version 2 (demo file for StoryZLine; not real code). No @Component: wired another way. */
public class SubmitProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        exchange.setProperty("apiVersion", "2");
    }
}
