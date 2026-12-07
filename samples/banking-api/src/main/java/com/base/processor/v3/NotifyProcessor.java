package com.base.processor.v3;

import com.base.BaseProcessor;
import com.base.BeanNames;
import org.apache.camel.Exchange;
import org.springframework.stereotype.Component;

/** Tells the customer (demo file for StoryZLine; not real code). Its name is a constant; it is a Processor through BaseProcessor. */
@Component(BeanNames.NOTIFY_CUSTOMER)
public class NotifyProcessor extends BaseProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("notified", Boolean.TRUE);
    }
}
