package com.base.util;

import org.apache.camel.Exchange;
import org.apache.camel.Processor;
import org.springframework.stereotype.Component;

/** Masks the account number (demo file for StoryZLine; not real code). A processor kept in a util folder. */
@Component("maskAccount")
public class MaskAccountProcessor implements Processor {

    @Override
    public void process(Exchange exchange) throws Exception {
        exchange.getIn().setHeader("account", MoneyUtils.mask(exchange.getIn().getHeader("account", String.class)));
    }
}
