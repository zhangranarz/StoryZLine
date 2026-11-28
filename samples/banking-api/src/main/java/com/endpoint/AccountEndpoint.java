package com.endpoint;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Account enquiries (demo file for StoryZLine; not real code). */
@RestController
@RequestMapping("/accounts")
public class AccountEndpoint {

    private final AccountApi accountApi;

    public AccountEndpoint(AccountApi accountApi) {
        this.accountApi = accountApi;
    }

    @GetMapping("/{accountId}")
    public ResponseEntity<Account> getAccount(@PathVariable String accountId) {
        return ResponseEntity.ok(accountApi.getAccount(accountId));
    }

    @GetMapping("/{accountId}/balance")
    public ResponseEntity<Balance> getBalance(@PathVariable String accountId) {
        return ResponseEntity.ok(accountApi.getBalance(accountId));
    }

    @PutMapping("/{accountId}/nickname")
    public ResponseEntity<Void> renameAccount(@PathVariable String accountId, @RequestBody String nickname) {
        accountApi.rename(accountId, nickname);
        return ResponseEntity.noContent().build();
    }
}
