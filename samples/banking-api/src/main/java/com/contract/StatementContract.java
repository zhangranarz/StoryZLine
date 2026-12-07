package com.contract;

import org.springframework.web.bind.annotation.*;

/** The statement API: the mappings are here, the code is in StatementResource (demo file for StoryZLine; not real code). */
@RequestMapping("/statements")
public interface StatementContract {

    @GetMapping("/{accountId}")
    StatementList listStatements(@PathVariable("accountId") String accountId);

    @PostMapping("/{accountId}/email")
    void emailStatement(@PathVariable("accountId") String accountId, @RequestBody EmailRequest request);
}
