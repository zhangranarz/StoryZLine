package com.spl.pay.api;

import com.spl.core.api.SubmitApi;
import org.springframework.stereotype.Component;

/** Implements the interface of spl-core; its Command is there too (demo file for StoryZLine; not real code). */
@Component
public class SubmitController implements SubmitApi {

    @Override
    @CommandHandler(command = "SubmitPaymentCommand")
    public String submitPayment(String request) {
        return "accepted";
    }
}
