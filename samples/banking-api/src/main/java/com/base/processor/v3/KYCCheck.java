package com.base.processor.v3;

import com.base.BaseProcessor;
import org.apache.camel.Exchange;
import org.springframework.stereotype.Service;

/** Know-your-customer check (demo file for StoryZLine; not real code). Spring keeps the name KYCCheck: it starts with two capitals. */
@Service
public class KYCCheck extends BaseProcessor {

    @Override
    protected void handle(Exchange exchange) {
        exchange.setProperty("kycChecked", Boolean.TRUE);
    }
}
