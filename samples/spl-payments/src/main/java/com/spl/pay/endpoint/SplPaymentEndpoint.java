package com.spl.pay.endpoint;

import com.spl.core.api.SubmitApi;
import com.spl.core.common.SplPaths;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Its paths and the interface it calls are in spl-core (demo file for StoryZLine; not real code). */
@RestController
@RequestMapping(SplPaths.PAYMENTS)
public class SplPaymentEndpoint {

    private final SubmitApi submitApi;

    public SplPaymentEndpoint(SubmitApi submitApi) {
        this.submitApi = submitApi;
    }

    @PostMapping(SplPaths.SUBMIT)
    public String submitPayment(@RequestBody String request) {
        return submitApi.submitPayment(request);
    }
}
