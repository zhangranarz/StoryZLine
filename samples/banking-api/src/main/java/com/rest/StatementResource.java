package com.rest;

import com.contract.StatementContract;
import org.springframework.web.bind.annotation.RestController;

/** Implements the mappings of StatementContract (demo file for StoryZLine; not real code). */
@RestController
public class StatementResource implements StatementContract {

    @Override
    public StatementList listStatements(String accountId) {
        return statements.list(accountId);
    }

    @Override
    public void emailStatement(String accountId, EmailRequest request) {
        statements.email(accountId, request.getAddress());
    }
}
