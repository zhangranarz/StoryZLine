package com.base;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;

/** What the v3 processors share (demo file for StoryZLine; not real code). */
public abstract class BaseProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        handle(exchange);
    }

    protected abstract void handle(Exchange exchange) throws Exception;
}
