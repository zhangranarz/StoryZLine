package com.endpoint;

import com.common.ApiPaths;
import org.springframework.web.bind.annotation.*;

/** Cards, with its paths in constants (demo file for StoryZLine; not real code). */
@RestController
@RequestMapping(ApiPaths.CARDS)
public class CardEndpoint {

    private static final String BLOCK = "/block";

    @GetMapping(ApiPaths.CARD_ID)
    public Card getCard(@PathVariable String cardId) {
        return cards.find(cardId);
    }

    @PostMapping(ApiPaths.CARD_ID + BLOCK)
    public void blockCard(@PathVariable String cardId) {
        cards.block(cardId);
    }

    @PutMapping(path = ApiPaths.Limits.DAILY, consumes = "application/json")
    public void setDailyLimit(@PathVariable String cardId, @RequestBody Limit limit) {
        cards.limit(cardId, limit);
    }
}
