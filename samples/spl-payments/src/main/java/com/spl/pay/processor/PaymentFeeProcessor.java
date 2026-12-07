package com.spl.pay.processor;

import com.spl.core.processor.BaseSplProcessor;
import org.apache.camel.Exchange;
import org.springframework.stereotype.Component;

/** A Processor through its parent in spl-core (demo file for StoryZLine; not real code). */
@Component("paymentFee")
public class PaymentFeeProcessor extends BaseSplProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("fee", 2);
    }
}
