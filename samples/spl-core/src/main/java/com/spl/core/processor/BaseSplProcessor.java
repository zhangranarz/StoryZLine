package com.spl.core.processor;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;

/** The parent of the SPL processors (demo file for StoryZLine; not real code). */
public abstract class BaseSplProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        handle(exchange);
    }

    protected abstract void handle(Exchange exchange) throws Exception;
}
