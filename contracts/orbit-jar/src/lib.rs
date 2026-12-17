#![no_std]
//! OrbitJar — goal-based group savings jar on Stellar (Soroban).
//!
//! Anyone can open a jar with a savings goal (in stroops of the configured
//! token, the native XLM SAC on testnet) and a deadline. Contributors pool
//! funds into the contract. If the goal is met, the beneficiary releases the
//! full amount. If the deadline passes with the goal unmet, every contributor
//! is refunded exactly what they put in.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Env, Vec,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
pub enum JarStatus {
    Open = 0,
    Released = 1,
    Refunded = 2,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Jar {
    pub id: u64,
    pub creator: Address,
    pub beneficiary: Address,
    /// Savings goal, in token stroops (1 XLM = 10_000_000 stroops).
    pub goal: i128,
    /// Total contributed so far, in stroops.
    pub raised: i128,
    /// Unix timestamp after which an unmet jar can be refunded.
    pub deadline: u64,
    pub status: JarStatus,
    pub contributors: Vec<Address>,
}

#[derive(Clone)]
#[contracttype]
enum DataKey {
    Token,
    NextId,
    Jar(u64),
    Contribution(u64, Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    InvalidGoal = 1,
    InvalidDeadline = 2,
    JarNotFound = 3,
    JarNotOpen = 4,
    InvalidAmount = 5,
    DeadlinePassed = 6,
    GoalNotMet = 7,
    DeadlineNotReached = 8,
    GoalAlreadyMet = 9,
}

#[contract]
pub struct OrbitJar;

#[contractimpl]
impl OrbitJar {
    /// `token` is the SAC address funds are pooled in
    /// (native XLM SAC on testnet: CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC).
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextId, &1u64);
    }

    /// Open a new jar. Returns the jar id.
    pub fn create_jar(
        env: Env,
        creator: Address,
        beneficiary: Address,
        goal: i128,
        deadline: u64,
    ) -> Result<u64, Error> {
        creator.require_auth();
        if goal <= 0 {
            return Err(Error::InvalidGoal);
        }
        if deadline <= env.ledger().timestamp() {
            return Err(Error::InvalidDeadline);
        }
        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        let jar = Jar {
            id,
            creator,
            beneficiary,
            goal,
            raised: 0,
            deadline,
            status: JarStatus::Open,
            contributors: Vec::new(&env),
        };
        env.storage().persistent().set(&DataKey::Jar(id), &jar);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        env.events()
            .publish((symbol_short!("created"), id), (goal, deadline));
        Ok(id)
    }

    /// Contribute `amount` stroops from `from` into jar `id`.
    /// Pulls the tokens into the contract via the SAC transfer.
    pub fn contribute(env: Env, id: u64, from: Address, amount: i128) -> Result<i128, Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut jar = Self::load_jar(&env, id)?;
        if jar.status != JarStatus::Open {
            return Err(Error::JarNotOpen);
        }
        if env.ledger().timestamp() > jar.deadline {
            return Err(Error::DeadlinePassed);
        }
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).transfer(
            &from,
            &env.current_contract_address(),
            &amount,
        );
        let key = DataKey::Contribution(id, from.clone());
        let prev: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if prev == 0 {
            jar.contributors.push_back(from.clone());
        }
        env.storage().persistent().set(&key, &(prev + amount));
        jar.raised += amount;
        env.storage().persistent().set(&DataKey::Jar(id), &jar);
        env.events()
            .publish((symbol_short!("contrib"), id), (from, amount));
        Ok(jar.raised)
    }

    /// Release the pooled funds to the beneficiary. Only once the goal is met.
    pub fn release(env: Env, id: u64) -> Result<i128, Error> {
        let mut jar = Self::load_jar(&env, id)?;
        jar.beneficiary.require_auth();
        if jar.status != JarStatus::Open {
            return Err(Error::JarNotOpen);
        }
        if jar.raised < jar.goal {
            return Err(Error::GoalNotMet);
        }
        let amount = jar.raised;
        jar.status = JarStatus::Released;
        env.storage().persistent().set(&DataKey::Jar(id), &jar);
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_id).transfer(
            &env.current_contract_address(),
            &jar.beneficiary,
            &amount,
        );
        env.events()
            .publish((symbol_short!("released"), id), amount);
        Ok(amount)
    }

    /// Refund every contributor in full. Only after the deadline with the
    /// goal unmet. Anyone may trigger it; funds always go back to contributors.
    pub fn refund(env: Env, id: u64) -> Result<i128, Error> {
        let mut jar = Self::load_jar(&env, id)?;
        if jar.status != JarStatus::Open {
            return Err(Error::JarNotOpen);
        }
        if env.ledger().timestamp() <= jar.deadline {
            return Err(Error::DeadlineNotReached);
        }
        if jar.raised >= jar.goal {
            return Err(Error::GoalAlreadyMet);
        }
        let token_id: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let client = token::Client::new(&env, &token_id);
        let mut total: i128 = 0;
        for who in jar.contributors.iter() {
            let key = DataKey::Contribution(id, who.clone());
            let amt: i128 = env.storage().persistent().get(&key).unwrap_or(0);
            if amt > 0 {
                client.transfer(&env.current_contract_address(), &who, &amt);
                env.storage().persistent().set(&key, &0i128);
                total += amt;
            }
        }
        jar.status = JarStatus::Refunded;
        jar.raised = 0;
        env.storage().persistent().set(&DataKey::Jar(id), &jar);
        env.events().publish((symbol_short!("refunded"), id), total);
        Ok(total)
    }

    /// View a jar.
    pub fn get_jar(env: Env, id: u64) -> Result<Jar, Error> {
        Self::load_jar(&env, id)
    }

    /// How much `who` has contributed to jar `id` (stroops).
    pub fn contribution_of(env: Env, id: u64, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Contribution(id, who))
            .unwrap_or(0)
    }

    /// The SAC token this contract pools.
    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    fn load_jar(env: &Env, id: u64) -> Result<Jar, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Jar(id))
            .ok_or(Error::JarNotFound)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger as _};
    use soroban_sdk::token::{StellarAssetClient, TokenClient};

    const XLM: i128 = 10_000_000;

    fn setup() -> (Env, OrbitJarClient<'static>, Address, Address, Address) {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| l.timestamp = 1_000);
        let admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let token_id = sac.address();
        let contract_id = env.register(OrbitJar, (token_id.clone(),));
        let client = OrbitJarClient::new(&env, &contract_id);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let sac_client = StellarAssetClient::new(&env, &token_id);
        sac_client.mint(&alice, &(100 * XLM));
        sac_client.mint(&bob, &(100 * XLM));
        (env, client, token_id, alice, bob)
    }

    #[test]
    fn release_when_goal_met() {
        let (env, client, token_id, alice, bob) = setup();
        let beneficiary = Address::generate(&env);
        let id = client.create_jar(&alice, &beneficiary, &(10 * XLM), &2_000);
        assert_eq!(id, 1);
        assert_eq!(client.contribute(&id, &alice, &(6 * XLM)), 6 * XLM);
        assert_eq!(client.contribute(&id, &bob, &(4 * XLM)), 10 * XLM);
        let jar = client.get_jar(&id);
        assert_eq!(jar.raised, 10 * XLM);
        assert_eq!(jar.status, JarStatus::Open);
        assert_eq!(client.contribution_of(&id, &alice), 6 * XLM);

        assert_eq!(client.release(&id), 10 * XLM);
        let token = TokenClient::new(&env, &token_id);
        assert_eq!(token.balance(&beneficiary), 10 * XLM);
        assert_eq!(token.balance(&alice), 94 * XLM);
        assert_eq!(client.get_jar(&id).status, JarStatus::Released);
        // Double release / late contribute are rejected.
        assert!(client.try_release(&id).is_err());
        assert!(client.try_contribute(&id, &alice, &XLM).is_err());
    }

    #[test]
    fn refund_after_deadline_when_goal_unmet() {
        let (env, client, token_id, alice, bob) = setup();
        let beneficiary = Address::generate(&env);
        let id = client.create_jar(&alice, &beneficiary, &(50 * XLM), &2_000);
        client.contribute(&id, &alice, &(3 * XLM));
        client.contribute(&id, &bob, &(2 * XLM));
        client.contribute(&id, &alice, &XLM); // second contribution accumulates

        // Too early to refund, goal not met so no release either.
        assert!(client.try_refund(&id).is_err());
        assert!(client.try_release(&id).is_err());

        env.ledger().with_mut(|l| l.timestamp = 2_001);
        // Contributions after the deadline are rejected.
        assert!(client.try_contribute(&id, &alice, &XLM).is_err());

        assert_eq!(client.refund(&id), 6 * XLM);
        let token = TokenClient::new(&env, &token_id);
        assert_eq!(token.balance(&alice), 100 * XLM);
        assert_eq!(token.balance(&bob), 100 * XLM);
        assert_eq!(token.balance(&beneficiary), 0);
        assert_eq!(client.get_jar(&id).status, JarStatus::Refunded);
        assert!(client.try_refund(&id).is_err());
    }

    #[test]
    fn validation_errors() {
        let (env, client, _token_id, alice, _bob) = setup();
        let beneficiary = Address::generate(&env);
        assert!(client.try_create_jar(&alice, &beneficiary, &0, &2_000).is_err());
        assert!(client
            .try_create_jar(&alice, &beneficiary, &XLM, &500)
            .is_err());
        assert!(client.try_get_jar(&99).is_err());
        let id = client.create_jar(&alice, &beneficiary, &XLM, &2_000);
        assert!(client.try_contribute(&id, &alice, &0).is_err());
        assert!(client.try_contribute(&99, &alice, &XLM).is_err());
    }
}
