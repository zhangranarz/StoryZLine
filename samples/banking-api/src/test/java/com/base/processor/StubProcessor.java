package com.base.processor;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;
import org.springframework.stereotype.Component;

/** A stand-in for tests (demo file for StoryZLine; not real code): under src/test, so the Processor list leaves it out. */
@Component("submitProcessor")
public class StubProcessor implements Processor {

    @Override
    public void process(Exchange exchange) {
    }
}
